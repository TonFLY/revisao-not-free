-- Executar uma vez no SQL Server. Não remove dados existentes.
IF OBJECT_ID('dbo.ai_study_plan_days','U') IS NULL
CREATE TABLE dbo.ai_study_plan_days (
 user_id NVARCHAR(100) NOT NULL,
 exam NVARCHAR(40) NOT NULL,
 study_date DATE NOT NULL,
 topic NVARCHAR(200) NOT NULL,
 new_ids NVARCHAR(MAX) NOT NULL,
 review_ids NVARCHAR(MAX) NOT NULL,
 rationale NVARCHAR(1000) NULL,
 source NVARCHAR(40) NOT NULL DEFAULT 'ai',
 updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
 CONSTRAINT PK_ai_study_plan_days PRIMARY KEY(user_id,exam,study_date)
);
GO
CREATE OR ALTER VIEW dbo.vw_study_ai_export AS
SELECT q.user_id,q.exam,q.id AS question_id,q.topic,q.difficulty,q.status,
 q.question_type,q.question,q.option_a,q.option_b,q.option_c,q.option_d,
 q.correct,q.correct_json,q.interaction_json,q.explanation,q.last_reviewed,
 p.exam_date,p.study_days,
 COUNT(a.attempt_id) AS attempts,
 SUM(CASE WHEN a.is_correct=1 THEN 1 ELSE 0 END) AS correct_attempts,
 SUM(CASE WHEN a.is_correct=0 THEN 1 ELSE 0 END) AS wrong_attempts,
 MAX(a.answered_at) AS last_answered_at
FROM dbo.dp300_questions q
LEFT JOIN dbo.study_plans p ON p.user_id=q.user_id AND p.exam=q.exam
LEFT JOIN dbo.question_attempts a ON a.question_id=q.id AND a.user_id=q.user_id AND a.exam=q.exam
GROUP BY q.user_id,q.exam,q.id,q.topic,q.difficulty,q.status,
 q.question_type,q.question,q.option_a,q.option_b,q.option_c,q.option_d,
 q.correct,q.correct_json,q.interaction_json,q.explanation,q.last_reviewed,
 p.exam_date,p.study_days;
GO
