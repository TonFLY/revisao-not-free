-- Execução manual de contingência. O backend tenta criar estas tabelas automaticamente.
-- Se o usuário SQL da Vercel não tiver CREATE TABLE, rode uma vez no SSMS.
IF OBJECT_ID('dbo.mcp_oauth_codes','U') IS NULL
BEGIN
 CREATE TABLE dbo.mcp_oauth_codes (
  code_hash CHAR(64) NOT NULL PRIMARY KEY,
  client_id NVARCHAR(1500) NOT NULL,
  redirect_uri NVARCHAR(1000) NOT NULL,
  challenge VARCHAR(43) NOT NULL,
  resource NVARCHAR(500) NOT NULL,
  scope NVARCHAR(100) NOT NULL,
  expires_at DATETIME2 NOT NULL
 );
END;
GO
IF OBJECT_ID('dbo.mcp_oauth_refresh','U') IS NULL
BEGIN
 CREATE TABLE dbo.mcp_oauth_refresh (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  client_id NVARCHAR(1500) NOT NULL,
  resource NVARCHAR(500) NOT NULL,
  scope NVARCHAR(100) NOT NULL,
  expires_at DATETIME2 NOT NULL
 );
END;
GO
IF OBJECT_ID('dbo.study_daily_topics','U') IS NULL
BEGIN
 CREATE TABLE dbo.study_daily_topics (
  user_id NVARCHAR(100) NOT NULL,
  exam NVARCHAR(40) NOT NULL,
  study_date DATE NOT NULL,
  topic NVARCHAR(200) NOT NULL,
  updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_study_daily_topics PRIMARY KEY(user_id,exam,study_date)
 );
END;
GO
-- Limpeza segura de credenciais temporárias expiradas.
DELETE FROM dbo.mcp_oauth_codes WHERE expires_at<SYSUTCDATETIME();
DELETE FROM dbo.mcp_oauth_refresh WHERE expires_at<SYSUTCDATETIME();
