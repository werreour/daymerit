-- Optional synthetic local data. Never applied by deploy.
INSERT INTO events (id,date,time,title,points,context,description) VALUES
('demo-walk','2026-12-05','18:30','Walk without a phone',2,'A quiet break after a busy afternoon.','Forty-five minutes along the river, with the phone left at home.'),
('demo-feed','2026-12-05','13:10','Mindless scrolling',-3,'Tired after lunch.','Lost track of time scrolling.'),
('demo-reading','2026-12-05','09:20','Focused learning',8,'Morning reading.','Finished a chapter and wrote two useful notes.'),
('demo-training','2026-12-04','17:40','Training',10,'Health.','An hour of planned exercise.'),
('demo-task','2026-12-04','11:00','Focused work',7,'Work.','Made progress on a difficult task.')
ON CONFLICT(id) DO NOTHING;
