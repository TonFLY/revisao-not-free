SET XACT_ABORT ON;
BEGIN TRANSACTION;
DECLARE @lock_result INT;
EXEC @lock_result = sys.sp_getapplock @Resource = N'revisao-case-studies-schema'
    ,@LockMode = N'Exclusive', @LockOwner = N'Transaction', @LockTimeout = 15000;
IF @lock_result < 0 THROW 50002, 'Não foi possível preparar o módulo de estudos de caso.', 1;
IF OBJECT_ID(N'dbo.case_studies', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.case_studies
    (
        user_id NVARCHAR(100) NOT NULL
        ,exam NVARCHAR(40) NOT NULL
        ,case_id NVARCHAR(80) NOT NULL
        ,title NVARCHAR(300) NOT NULL
        ,document NVARCHAR(MAX) NOT NULL
        ,question_count INT NOT NULL
        ,created_at DATETIME2 NOT NULL CONSTRAINT DF_case_studies_created DEFAULT SYSUTCDATETIME()
        ,CONSTRAINT PK_case_studies PRIMARY KEY (user_id, exam, case_id)
        ,CONSTRAINT CK_case_studies_document CHECK (ISJSON(document) = 1)
    );
END;
IF OBJECT_ID(N'dbo.case_study_attempts', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.case_study_attempts
    (
        user_id NVARCHAR(100) NOT NULL
        ,exam NVARCHAR(40) NOT NULL
        ,case_id NVARCHAR(80) NOT NULL
        ,attempt_id UNIQUEIDENTIFIER NOT NULL
        ,question_id NVARCHAR(80) NOT NULL
        ,selected_json NVARCHAR(MAX) NOT NULL
        ,is_correct BIT NOT NULL
        ,answered_at DATETIME2 NOT NULL CONSTRAINT DF_case_study_attempts_answered DEFAULT SYSUTCDATETIME()
        ,CONSTRAINT PK_case_study_attempts PRIMARY KEY (user_id, exam, case_id, attempt_id)
        ,CONSTRAINT FK_case_study_attempts_case FOREIGN KEY (user_id, exam, case_id)
            REFERENCES dbo.case_studies (user_id, exam, case_id)
    );
    CREATE INDEX IX_case_study_attempts_progress ON dbo.case_study_attempts
        (user_id, exam, case_id, question_id, answered_at DESC) INCLUDE (is_correct);
END;
COMMIT;
