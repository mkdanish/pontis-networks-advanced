// Which edition a test runs against (EDITION=enarsi), and where its built file is.
import { pathToFileURL } from 'url';
import { resolve } from 'path';
export const EDITIONS = ['enarsi'];
export const ED = process.env.EDITION || 'enarsi';
export const PAGE = pathToFileURL(resolve(`dist/PontisNetworks-Advanced-${ED.toUpperCase()}.html`)).href;
export const edition = (ed = ED) => import(`../src/editions/${ed}/index.js`);
