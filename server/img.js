// 圖片地址：電腦版經本機轉送並快取；手機獨立版換成直連（web/shim/img.js）
export const iaImg = (id) => `/img/ia/${encodeURIComponent(id)}`;
export const urlImg = (u) => `/img/url?u=${encodeURIComponent(u)}`;
export const libImg = (id) => `/img/lib/${id}`;
