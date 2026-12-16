// 引擎随每个内置效果单独安装材质、着色器和纹理。依赖文件名不一定等于特效名。
const descriptor = /^effects\/[\w.-]+\/effect\.json$/;
const dependency = /^(?:materials|shaders)\/effects\/[\w./-]+$/;
export const normal = (name: string) => name.replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '').toLowerCase();

type Bytes = Uint8Array | null;
type Read = (name: string, signal?: AbortSignal) => Promise<Bytes>;

export function assetReader(local: Read, engine?: Read): Read {
  const aliases = new Map<string, string>();
  const cache = new Map<string, Promise<Bytes>>();

  async function load(name: string, key: string, signal?: AbortSignal) {
    let value = await local(name, signal);
    // 有的散装材质已带图片扩展名，渲染器探测源图时仍会自动再追加一次。
    if (!value && /^materials\/.*\.(png|jpe?g|tex)\.\1$/.test(key)) {
      value = await local(name.slice(0, name.lastIndexOf('.')), signal);
    }
    if (!engine) return value;
    if (!value && /^(?:effects|materials\/effects|shaders\/effects)\//.test(key)) {
      const nested = aliases.get(key);
      if (nested) value = await engine(nested, signal);
      value ??= await engine(name, signal);
    }
    if (value && descriptor.test(key)) {
      let manifest;
      try { manifest = JSON.parse(new TextDecoder().decode(value).replace(/,\s*([}\]])/g, '$1')); }
      catch { return value; } // 交给渲染器报告原始文件的解析错误。
      if (Array.isArray(manifest?.dependencies)) {
        const folder = key.slice(0, key.lastIndexOf('/') + 1);
        for (const path of manifest.dependencies) {
          if (typeof path !== 'string') continue;
          const child = normal(path);
          if (!dependency.test(child) || child.split('/').includes('..')) continue;
          aliases.set(child, folder + path);
        }
      }
    }
    return value;
  }

  return (name, signal) => {
    const key = normal(name);
    const pending = cache.get(key);
    if (pending) return pending;
    const result = load(name, key, signal);
    cache.set(key, result);
    return result;
  };
}
