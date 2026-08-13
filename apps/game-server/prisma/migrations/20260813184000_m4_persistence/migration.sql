-- CreateEnum
CREATE TYPE "RunOutcome" AS ENUM ('VICTORY', 'DEFEAT', 'ABANDONED');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "profiles" (
    "user_id" UUID NOT NULL,
    "currency" INTEGER NOT NULL DEFAULT 0,
    "progression_version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "unlocks" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "unlock_type" TEXT NOT NULL,
    "unlock_key" TEXT NOT NULL,
    "unlocked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "unlocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "runs" (
    "id" UUID NOT NULL,
    "seed" INTEGER NOT NULL DEFAULT 1,
    "difficulty" TEXT NOT NULL DEFAULT 'normal',
    "status" "RunStatus" NOT NULL DEFAULT 'PENDING',
    "outcome" "RunOutcome" NOT NULL,
    "build_version" TEXT NOT NULL,
    "content_version" INTEGER NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3),
    "retries" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "run_players" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "character_id" TEXT NOT NULL,
    "stats" JSONB NOT NULL DEFAULT '{}',
    "rewards" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "run_players_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reward_grants" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "grant_key" TEXT NOT NULL,
    "reward_type" TEXT NOT NULL,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "unlocks_user_id_idx" ON "unlocks"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "unlocks_user_id_unlock_type_unlock_key_key" ON "unlocks"("user_id", "unlock_type", "unlock_key");

-- CreateIndex
CREATE INDEX "run_players_user_id_idx" ON "run_players"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "run_players_run_id_user_id_key" ON "run_players"("run_id", "user_id");

-- CreateIndex
CREATE INDEX "reward_grants_run_id_idx" ON "reward_grants"("run_id");

-- CreateIndex
CREATE UNIQUE INDEX "reward_grants_user_id_grant_key_key" ON "reward_grants"("user_id", "grant_key");

-- AddForeignKey
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unlocks" ADD CONSTRAINT "unlocks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_players" ADD CONSTRAINT "run_players_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "run_players" ADD CONSTRAINT "run_players_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reward_grants" ADD CONSTRAINT "reward_grants_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

