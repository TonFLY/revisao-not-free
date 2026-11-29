IF OBJECT_ID(N'dbo.study_chat_requests', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.study_chat_requests (
        request_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY
        ,user_id NVARCHAR(100) NOT NULL
        ,exam NVARCHAR(40) NOT NULL
        ,created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
        ,finished_at DATETIME2 NULL
        ,reserved_tokens INT NOT NULL
        ,actual_tokens INT NULL
    );
    CREATE INDEX IX_study_chat_requests_created_at
        ON dbo.study_chat_requests(created_at)
        INCLUDE (finished_at, reserved_tokens, actual_tokens);
END;
