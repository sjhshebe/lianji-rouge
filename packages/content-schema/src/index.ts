/**
 * @roguelink/content-schema — 角色、武器、敌人等内容配置定义（M2-01）。
 *
 * 本包只含"不敏感的内容定义与校验 Schema"，不包含权威战斗逻辑（文档 5.3）。
 * - Schema 定义见 `schemas.ts`；
 * - M2-01 默认内容常量见 `content.ts`（与 content/*.json 一致，CI 校验）。
 */

export * from "./schemas.js";
export * from "./content.js";
export * from "./content-version.js";
