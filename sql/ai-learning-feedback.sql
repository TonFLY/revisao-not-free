-- Feedback individual de aprendizagem; executar após sql/ai-study-planner.sql.
IF OBJECT_ID('dbo.study_learning_feedback','U') IS NULL
BEGIN
 CREATE TABLE dbo.study_learning_feedback(
  id INT IDENTITY(1,1) PRIMARY KEY,
  user_id NVARCHAR(100) NOT NULL,
  exam NVARCHAR(40) NOT NULL,
  topic NVARCHAR(200) NOT NULL,
  difficulty_level NVARCHAR(20) NOT NULL,
  comment NVARCHAR(1000) NULL,
  question_id INT NULL,
  is_resolved BIT NOT NULL CONSTRAINT DF_study_learning_feedback_resolved DEFAULT 0,
  created_at DATETIME2 NOT NULL CONSTRAINT DF_study_learning_feedback_created DEFAULT SYSUTCDATETIME(),
  updated_at DATETIME2 NOT NULL CONSTRAINT DF_study_learning_feedback_updated DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_study_learning_feedback_level CHECK(difficulty_level IN ('difficulty','uncertain','review'))
 );
 CREATE INDEX IX_study_learning_feedback_user ON dbo.study_learning_feedback(user_id,exam,is_resolved,updated_at DESC);
END;
GO
CREATE OR ALTER VIEW dbo.vw_study_ai_feedback_export AS
SELECT id,user_id,exam,topic,difficulty_level,comment,question_id,is_resolved,created_at,updated_at
FROM dbo.study_learning_feedback;
GO
