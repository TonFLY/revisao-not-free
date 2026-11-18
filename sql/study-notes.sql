IF OBJECT_ID(N'dbo.study_notes', N'U') IS NULL
BEGIN
    BEGIN TRY
        CREATE TABLE dbo.study_notes (
            user_id NVARCHAR(100) NOT NULL PRIMARY KEY,
            note_text VARCHAR(MAX) COLLATE Latin1_General_100_CI_AS_SC_UTF8 NOT NULL,
            note_version ROWVERSION NOT NULL
        );
    END TRY
    BEGIN CATCH
        -- Duas instâncias podem abrir a aba pela primeira vez ao mesmo tempo.
        IF ERROR_NUMBER() <> 2714 OR OBJECT_ID(N'dbo.study_notes', N'U') IS NULL
            THROW;
    END CATCH;
END;
