/**
 * 协议版本号：客户端与服务端建立连接时互相校验。
 * 协议不兼容变更（新增必需字段、字段语义变化）时递增；仅新增可选字段可保持版本不变。
 */
export const PROTOCOL_VERSION = 1 as const;
