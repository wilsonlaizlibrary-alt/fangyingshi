import { poster } from '../store.js';
export const iaImg = (id) => `https://archive.org/services/img/${encodeURIComponent(id)}`;
export const urlImg = (u) => u;
export const libImg = (id) => poster(id);
