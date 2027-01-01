import type { ReactNode } from 'react';
import type { Icon } from '@phosphor-icons/react';

export function Head({ icon: I, title, children }: { icon: Icon; title: string; children?: ReactNode }) {
  return (
    <header className="flex h-7 flex-none items-center gap-2">
      <I size={18} className="flex-none text-accent" weight="duotone" />
      <h2 className="truncate text-[0.86rem] font-[420]">{title}</h2>
      <div className="ml-auto flex items-center gap-1 text-[0.78rem] text-dim">{children}</div>
    </header>
  );
}
export const Empty = ({ children }: { children: ReactNode }) => <div className="grid h-full flex-1 place-content-center justify-items-center gap-2 px-2 text-center text-dim">{children}</div>;
