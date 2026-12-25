'use strict';
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const content = require('./local-demo-data');

const profiles = [
  { key: 'admin', label: 'administrador', name: 'Administrador', description: 'Painel, conteúdos e concessões manuais.' },
  { key: 'dp700', label: 'aluno DP-700', name: 'Aluno DP-700', description: 'Acesso individual à DP-700.' },
  { key: 'global', label: 'aluno com acesso global', name: 'Aluno com acesso global', description: 'Acesso manual a todas as certificações ativas.' },
  { key: 'sem-acesso', label: 'aluno sem acesso', name: 'Aluno sem acesso', description: 'Catálogo sem certificações liberadas e sem assinatura.' },
].map(profile => ({
  ...profile, subject: 'revisao-local:' + profile.key, email: profile.key + '@revisao-local.example.test'
}));

const hash = value => createHash('sha256').update(value).digest('hex');

async function addContent(db, code, cert, data, accounts) {
  const image = await readFile(join(__dirname, 'local-demo-images', code + '.png'));
  for (const [index, item] of data.questions.entries()) {
    const [stem, answer, wrongA, wrongB, explanation] = item;
    const question = (await db.query("INSERT INTO questions(status,origin,license_status) VALUES('published','editorial','authorized') RETURNING id")).rows[0].id;
    const options = [answer, wrongA, wrongB];
    const correct = index % options.length;
    [options[0], options[correct]] = [options[correct], options[0]];
    const keys = ['A', 'B', 'C'];
    const version = (await db.query(`INSERT INTO question_versions(question_id,version_no,fingerprint,question_type,stem,
      interaction,answer_key,explanation,source_name) VALUES($1,1,$2,'single_choice',$3,$4,$5,$6,'Revisão · Demonstração original') RETURNING id`,
    [question, hash(code + stem), stem, JSON.stringify({ options: options.map((text, i) => ({ id: keys[i], text })) }),
      JSON.stringify([keys[correct]]), explanation])).rows[0].id;
    for (const [i, option] of options.entries()) {
      await db.query('INSERT INTO question_options(version_id,option_key,position,body) VALUES($1,$2,$3,$4)', [version, keys[i], i, option]);
    }
    await db.query('UPDATE questions SET current_version_id=$1 WHERE id=$2', [version, question]);
    await db.query('INSERT INTO question_certifications(question_id,certification_id) VALUES($1,$2)', [question, cert]);
    if (index === 0) {
      await db.query(`INSERT INTO question_assets(version_id,kind,mime_type,sha256,byte_size,data,alt_text)
        VALUES($1,'image','image/png',$2,$3,$4,$5)`, [version, hash(image), image.length, image, data.diagram]);
    }
  }
  const [question, answer, wrongA, wrongB, explanation] = data.questions[0];
  const key = 'local-' + code.toLowerCase();
  const scenario = { id: key, title: data.title, sections: [{ id: 'contexto', title: 'Contexto', content: data.context }],
    questions: [{ id: 'q1', question, type: 'single_choice',
      options: [answer, wrongA, wrongB].map((text, index) => ({ id: ['A', 'B', 'C'][index], text })),
      correct: ['A'], explanation }] };
  await db.query(`INSERT INTO case_studies(certification_id,fingerprint,legacy_case_key,title,document,status,license_status)
    VALUES($1,$2,$3,$4,$5,'published','authorized')`, [cert, hash(key), key, data.title, scenario]);

  const materials = [
    ['Guia · ' + data.title, 'guide', null, data.context + '\n\n' + explanation],
    ['Laboratório · ' + code, 'lab', null, data.lab],
    ['Guia individual · acesso global · ' + code, 'guide', accounts.global, 'Anote a sua primeira hipótese e compare com a explicação do caso.'],
  ];
  if (code === 'DP-700') materials.push(['Guia individual · aluno DP-700', 'guide', accounts.dp700, 'Confira a chave de negócio e explique por que o lote pode ser repetido com segurança.']);
  for (const [title, kind, user, body] of materials) {
    const material = (await db.query(`INSERT INTO study_materials(certification_id,assigned_user_id,title,kind,status,license_status,license_note)
      VALUES($1,$2,$3,$4,'published','authorized','Texto original da demonstração Revisão') RETURNING id`, [cert, user, title, kind])).rows[0].id;
    await db.query('INSERT INTO study_material_contents(material_id,body_text) VALUES($1,$2)', [material, body]);
  }

  const audience = code === 'DP-700' ? ['admin', 'global', 'dp700'] : ['admin', 'global'];
  for (const profile of audience) {
    const user = accounts[profile];
    await db.query('INSERT INTO flashcards(user_id,certification_id,front,back) VALUES($1,$2,$3,$4)', [user, cert, question, explanation]);
    await db.query('INSERT INTO certification_notes(user_id,certification_id,note_text) VALUES($1,$2,$3)',
      [user, cert, 'Nota demonstrativa de ' + profiles.find(item => item.key === profile).name + ' · ' + code]);
    await db.query('INSERT INTO study_plans(user_id,certification_id,exam_date,study_days) VALUES($1,$2,current_date+30,ARRAY[1,3,5]::smallint[])',
      [user, cert]);
  }
}

async function seedLocal(db) {
  await db.query('BEGIN');
  try {
    await db.query('CREATE TABLE IF NOT EXISTS local_demo_seed (version int PRIMARY KEY)');
    const marker = await db.query('INSERT INTO local_demo_seed VALUES(1) ON CONFLICT DO NOTHING RETURNING version');
    if (marker.rowCount) {
      const accounts = {};
      for (const profile of profiles) {
        const user = (await db.query('INSERT INTO users(handle,display_name,email) VALUES($1,$2,$3) RETURNING id',
          ['local-' + profile.key, profile.name, profile.email])).rows[0].id;
        accounts[profile.key] = user;
        await db.query("INSERT INTO user_identities(provider,subject,user_id) VALUES('google',$1,$2)", [profile.subject, user]);
        await db.query('INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE code=$2',
          [user, profile.key === 'admin' ? 'admin' : 'student']);
      }
      const certs = Object.fromEntries((await db.query("SELECT code,id FROM certifications WHERE status='active'")).rows.map(c => [c.code, c.id]));
      await db.query("INSERT INTO user_certifications(user_id,certification_id,source) VALUES($1,$2,'manual'),($3,NULL,'manual')",
        [accounts.dp700, certs['DP-700'], accounts.global]);
      for (const [code, data] of Object.entries(content)) await addContent(db, code, certs[code], data, accounts);
    }
    await db.query('COMMIT');
    return Boolean(marker.rowCount);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

module.exports = { profiles, seedLocal };
