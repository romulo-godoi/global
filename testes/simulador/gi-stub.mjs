import {core} from './gi-core.mjs';
const ns = new URL(import.meta.url).searchParams.get('ns');
if (ns === 'Secret') throw new Error('sem libsecret no simulador');
export default core[ns];
