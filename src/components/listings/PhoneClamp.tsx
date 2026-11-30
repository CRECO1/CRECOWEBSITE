'use client';

import { useId, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * On phones, shows only the top of a long block with a button to reveal the rest. From sm up it does nothing.
 * The content is always in the HTML (search engines and screen readers get all of it).
 */
export function PhoneClamp({ children, more, className }: { children: React.ReactNode; more: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={className}>
      <div
        id={id}
        className={cn(!open && 'max-sm:max-h-56 max-sm:overflow-hidden max-sm:[mask-image:linear-gradient(to_bottom,black_70%,transparent)]')}
      >
        {children}
      </div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(o => !o)}
        className="mt-2 min-h-11 text-body-sm font-semibold text-gold-dark underline underline-offset-4 sm:hidden"
      >
        {open ? 'Show less' : more}
      </button>
    </div>
  );
}
