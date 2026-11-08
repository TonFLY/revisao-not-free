-- Fila de recomendações da IA, separada do calendário legado de estudo.
IF OBJECT_ID(N'dbo.study_ai_focus_queues', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.study_ai_focus_queues (
    user_id NVARCHAR(100) NOT NULL,
    exam NVARCHAR(40) NOT NULL,
    study_date DATE NOT NULL,
    question_ids NVARCHAR(MAX) NOT NULL,
    title NVARCHAR(200) NOT NULL,
    rationale NVARCHAR(MAX) NULL,
    updated_at DATETIME2 NOT NULL CONSTRAINT DF_study_ai_focus_updated DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_study_ai_focus_queues PRIMARY KEY(user_id, exam, study_date),
    CONSTRAINT CK_study_ai_focus_json CHECK (ISJSON(question_ids)=1)
  );
END;
GO
