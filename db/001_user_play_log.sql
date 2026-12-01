CREATE TABLE IF NOT EXISTS user_play_log (
    play_id VARCHAR(128) NOT NULL,
    user_no BIGINT UNSIGNED NOT NULL,
    scenario_id VARCHAR(100) NOT NULL,
    score INT NOT NULL,
    result_state VARCHAR(20) NOT NULL,
    finished_at DATETIME(6) NOT NULL,

    PRIMARY KEY (play_id),

    KEY idx_user_finished (user_no, finished_at),

    CONSTRAINT fk_play_log_user
        FOREIGN KEY (user_no)
        REFERENCES users(user_no)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;