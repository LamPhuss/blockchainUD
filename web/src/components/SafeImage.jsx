// Creator images: https as given, ipfs:// through a public gateway. The server only stores https or ipfs links.
const GATEWAY = import.meta.env.VITE_IPFS_GATEWAY || 'https://ipfs.io/ipfs/';

export const resolveMedia = (url) => {
  const s = String(url || '');
  if (s.startsWith('ipfs://')) return GATEWAY + s.slice(7);
  return s.startsWith('https://') ? s : null;
};

export function SafeImage({ src, alt = '', className = '' }) {
  const url = resolveMedia(src);
  if (!url) return <span className={className} />;
  return <img className={className} src={url} alt={alt} loading="lazy" referrerPolicy="no-referrer" />;
}
