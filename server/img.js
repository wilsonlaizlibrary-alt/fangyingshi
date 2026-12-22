// 图片地址：电脑版经本机转送并缓存；手机独立版换成直连（web/shim/img.js）
export const iaImg = (id) => `/img/ia/${encodeURIComponent(id)}`;
export const urlImg = (u) => `/img/url?u=${encodeURIComponent(u)}`;
export const libImg = (id) => `/img/lib/${id}`;
