'use strict';
const fs = require('fs');
const path = require('path');
const { connect } = require('./mssql-ro');

(async () => {
  const master = await connect('master');
  const dbs = await master.q("SELECT name, state_desc, create_date FROM sys.databases WHERE database_id > 4 ORDER BY name");
  console.log('DATABASES', JSON.stringify(dbs));
  await master.close();
  const db = process.env.SRC_DB;
  if (!db) return;
  const c = await connect(db);
  const out = {};
  out.tables = await c.q(`SELECT s.name AS [schema], t.name AS [table], SUM(p.rows) AS row_count
    FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
    JOIN sys.partitions p ON p.object_id=t.object_id AND p.index_id IN (0,1)
    GROUP BY s.name, t.name ORDER BY s.name, t.name`);
  out.columns = await c.q(`SELECT s.name AS [schema], t.name AS [table], c.name AS [column], ty.name AS type, c.max_length, c.is_nullable
    FROM sys.columns c JOIN sys.tables t ON t.object_id=c.object_id JOIN sys.schemas s ON s.schema_id=t.schema_id
    JOIN sys.types ty ON ty.user_type_id=c.user_type_id ORDER BY s.name, t.name, c.column_id`);
  out.foreign_keys = await c.q(`SELECT fk.name, OBJECT_SCHEMA_NAME(fk.parent_object_id) AS child_schema, OBJECT_NAME(fk.parent_object_id) AS child_table,
    OBJECT_NAME(fk.referenced_object_id) AS parent_table, fk.delete_referential_action_desc AS on_delete FROM sys.foreign_keys fk`);
  out.indexes = await c.q(`SELECT OBJECT_SCHEMA_NAME(i.object_id) AS [schema], OBJECT_NAME(i.object_id) AS [table], i.name, i.type_desc, i.is_unique, i.is_primary_key
    FROM sys.indexes i WHERE i.name IS NOT NULL AND OBJECTPROPERTY(i.object_id,'IsUserTable')=1`);
  out.objects = await c.q(`SELECT type_desc, SCHEMA_NAME(schema_id) AS [schema], name FROM sys.objects WHERE type IN ('V','P','FN','IF','TF','TR') AND is_ms_shipped=0`);
  out.sizes = await c.q(`SELECT SUM(size)*8/1024 AS size_mb FROM sys.database_files`);
  const dir = path.join(__dirname, 'out');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'inventory.json'), JSON.stringify(out, null, 2));
  console.log('TABLES', JSON.stringify(out.tables));
  console.log('OBJECTS', JSON.stringify(out.objects));
  console.log('SIZE', JSON.stringify(out.sizes));
  await c.close();
})().catch(e => { console.error('ERRO:', e.code || '', e.message); process.exit(1); });
