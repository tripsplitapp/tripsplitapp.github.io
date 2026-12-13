import { useState } from "react";
import { Download, Share } from "lucide-react";
import { useInstall } from "@/lib/pwa";

/** "Install app" link. Uses the browser's own install prompt; on iPhone it explains Add to Home Screen. */
export function InstallApp({ className = "" }: { className?: string }) {
  const { canPrompt, installed, ios, prompt } = useInstall();
  const [help, setHelp] = useState(false);
  if (installed || (!canPrompt && !ios)) return null;
  if (canPrompt) return <button className={className} onClick={() => void prompt()}><Download size={14} className="mr-1 inline" />Install the app</button>;
  return (
    <span>
      <button className={className} onClick={() => setHelp((h) => !h)}><Download size={14} className="mr-1 inline" />Install the app</button>
      {help && <span className="mt-1 block text-xs text-slate-500">In Safari, tap <Share size={12} className="inline" /> Share, then “Add to Home Screen”.</span>}
    </span>
  );
}
