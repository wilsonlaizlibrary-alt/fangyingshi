export { $, h, toast, store, clock } from '../public/lib.js';
import run from './api.js';
export const api = (name, params, body) => run(name, params, body);
export const post = (name, b = {}) => run(name, null, b);
