CREATE TABLE "login_limits" (
    "key" TEXT PRIMARY KEY,
    "window" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL
);

CREATE INDEX "login_limits_window_idx" ON "login_limits" ("window");
