CREATE TABLE admission_request_limits (
    key TEXT PRIMARY KEY,
    window INTEGER NOT NULL,
    attempts INTEGER NOT NULL
);
CREATE INDEX admission_request_limits_window_idx ON admission_request_limits (window);
