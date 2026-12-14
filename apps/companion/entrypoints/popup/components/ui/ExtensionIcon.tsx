import { useState } from "react";

export function ExtensionIcon({ src }: { src: string | undefined }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <span aria-hidden className="size-6 shrink-0 rounded-control border border-dashed border-line-strong" />;
  }
  return <img src={src} alt="" className="size-6 shrink-0 object-contain" onError={() => setFailed(true)} />;
}
