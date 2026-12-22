import { films } from '../store.js';
import { matchNames } from '../../server/names.js';
export const scan = () => films.all().filter((f) => f.done);
export const searchLibrary = (names, year) => matchNames(scan(), names, year);
