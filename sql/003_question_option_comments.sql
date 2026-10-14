/* Execute uma vez no SQL Server antes de habilitar os comentários. */
IF OBJECT_ID(N'dbo.question_option_comments', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.question_option_comments (
    id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    question_id INT NOT NULL,
    option_key VARCHAR(12) NOT NULL,
    author_name NVARCHAR(60) NOT NULL,
    body NVARCHAR(1500) NOT NULL,
    delete_token_hash CHAR(64) NOT NULL,
    created_at DATETIME2(0) NOT NULL CONSTRAINT DF_question_option_comments_created DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_question_option_comments_question FOREIGN KEY(question_id)
      REFERENCES dbo.dp300_questions(id) ON DELETE CASCADE,
    CONSTRAINT CK_question_option_comments_option CHECK (option_key IN ('A','B','C','D','E','F')),
    CONSTRAINT CK_question_option_comments_body CHECK (LEN(LTRIM(RTRIM(body))) BETWEEN 3 AND 1500)
  );
  CREATE INDEX IX_question_option_comments_lookup
    ON dbo.question_option_comments(question_id,option_key,created_at DESC);
END;

/* Para instalações anteriores do MVP sem token de exclusão. */
IF COL_LENGTH('dbo.question_option_comments','delete_token_hash') IS NULL
BEGIN
  ALTER TABLE dbo.question_option_comments ADD delete_token_hash CHAR(64) NULL;
END;
