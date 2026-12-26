import { siteConfig } from '@/site.config';

/** Official Fenix Ninja mark. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <img
      src="/brand/logo_unicorn-bg.png"
      alt=""
      aria-hidden="true"
      className={
        className
          ? `${className} rounded-[8px] object-contain`
          : 'size-7 rounded-[8px] object-contain'
      }
    />
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark className="size-7 shrink-0" />
      <span
        style={{ fontFamily: 'var(--font-display)' }}
        className="text-[12px] tracking-[0.06em] text-ink max-[24rem]:hidden"
      >
        {siteConfig.name}
      </span>
    </span>
  );
}
