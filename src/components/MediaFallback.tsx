import { useState } from 'react';
import { Film } from 'lucide-react';

interface MediaFrameProps {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

export function MediaFrame({ src, alt, className = 'w-full h-full object-cover', fallbackLabel }: MediaFrameProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-zinc-200 via-zinc-100 to-zinc-300 dark:from-zinc-900 dark:via-zinc-800 dark:to-zinc-950 text-zinc-500 dark:text-zinc-400 p-4 text-center"
        role="img"
        aria-label={alt}
      >
        <Film className="w-7 h-7 opacity-60" />
        {fallbackLabel && <span className="text-xs font-medium line-clamp-2 max-w-[200px]">{fallbackLabel}</span>}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
    />
  );
}
