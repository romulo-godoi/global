const here = new URL('./', import.meta.url).href;
export async function resolve(specifier, context, next) {
    if (specifier === 'cairo') return {url: `${here}cairo-stub.mjs`, shortCircuit: true};
    if (specifier.startsWith('gi://')) return {url: `${here}gi-stub.mjs?ns=${specifier.slice(5).split('?')[0]}`, shortCircuit: true};
    if (specifier.startsWith('resource://')) return {url: `${here}shell-stub.mjs`, shortCircuit: true};
    if (specifier === './news.js' && /extension\.js$/.test(context.parentURL ?? '')) return {url: `${here}fake-news.mjs`, shortCircuit: true};
    return next(specifier, context);
}
