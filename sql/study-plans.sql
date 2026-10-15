IF OBJECT_ID('dbo.study_plans','U') IS NULL
BEGIN
  CREATE TABLE dbo.study_plans (
    user_id NVARCHAR(100) NOT NULL,
    exam NVARCHAR(40) NOT NULL,
    exam_date DATE NOT NULL,
    study_days NVARCHAR(30) NOT NULL DEFAULT N'0,1,2,3,4,5,6',
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_study_plans PRIMARY KEY (user_id, exam)
  );
END;

GO
-- Uma fila por usuário, certificação e dia; compartilhada entre dispositivos.
IF OBJECT_ID('dbo.study_daily_queues','U') IS NULL
BEGIN
  CREATE TABLE dbo.study_daily_queues (
    user_id NVARCHAR(100) NOT NULL,
    exam NVARCHAR(40) NOT NULL,
    study_date DATE NOT NULL,
    new_ids NVARCHAR(MAX) NOT NULL,
    review_ids NVARCHAR(MAX) NOT NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_study_daily_queues PRIMARY KEY (user_id,exam,study_date)
  );
END;
GO
