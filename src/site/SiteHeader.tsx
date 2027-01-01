import { categories } from '@/content/categories';
import { code } from '@/lib/strings';
import { siteConfig } from '@/site.config';
import { CategoryNav } from './CategoryNav';
import { OpenFileButton } from './FileEntry';
import { History, RotateCw, Search, Star, WifiOff } from './icons';
import { Link } from './Link';
import { LocaleToggle, T } from './LocaleControls';
import { Logo } from './Logo';
import { OfflineStatus } from './OfflineStatus';
import { SearchTrigger } from './SearchTrigger';
import { s } from '@/strings/site/header';
import { s as offline } from '@/strings/site/offline-status';

const NAV_LINK =
  'flex h-9 items-center gap-1.5 rounded-[8px] px-2.5 text-[13px] font-medium text-ink-soft press hover:bg-sunken hover:text-ink max-[20rem]:size-7 max-[20rem]:justify-center max-[20rem]:px-0';

const FENIX_LINK =
  'hidden h-8 shrink-0 press items-center justify-center rounded-[8px] border border-line-strong bg-surface px-3 font-mono text-[12px] font-medium text-ink-soft hover:border-accent-line hover:bg-accent-soft hover:text-ink sm:inline-flex';

export function SiteHeader() {
  return (
    <>
      {/* Named so that it holds still while a page cross-fades beneath it. */}
      <header
        style={{ viewTransitionName: 'site-header' }}
        className="sticky top-0 z-30 border-b border-line bg-sunken/85 backdrop-blur-md"
      >
        <div className="fenix-shell flex h-14 items-center gap-3 max-[20rem]:gap-1">
          <Link
            href="/"
            aria-label={s.home(siteConfig.name)}
            className="mr-1 flex shrink-0 items-center rounded-[8px] py-1 pr-1 max-[20rem]:mr-0 max-[20rem]:pr-0"
          >
            <Logo />
          </Link>
          <div className="flex min-w-0 flex-1 justify-end sm:justify-center">
            <SearchTrigger
              icon={<Search aria-hidden="true" />}
              label={s.searchLabel}
              placeholder={s.searchPlaceholder}
              ctrl={s.ctrl}
            />
          </div>
          <nav
            aria-label={s.yourTools}
            className="flex shrink-0 items-center gap-1 max-[20rem]:gap-0.5"
          >
            <OpenFileButton />
            <Link href="/favorites/" className={NAV_LINK}>
              <Star aria-hidden="true" className="size-4" />
              <span className="max-md:sr-only">
                <T ns="site/header" k="favorites" en={s.favorites} />
              </span>
            </Link>
            <Link href="/recent/" className={NAV_LINK}>
              <History aria-hidden="true" className="size-4" />
              <span className="max-md:sr-only">
                <T ns="site/header" k="recent" en={s.recent} />
              </span>
            </Link>
            <Link
              href="/agents/"
              className="hidden h-9 shrink-0 press items-center justify-center rounded-[8px] px-2.5 text-[13px] font-medium text-ink-soft hover:bg-sunken hover:text-ink sm:inline-flex"
            >
              <T ns="site/header" k="agents" en={s.agents} />
            </Link>
            <LocaleToggle switchToEnglish={s.switchToEnglish} switchToSpanish={s.switchToSpanish} />
            <a href="https://fenix.ninja" className={FENIX_LINK}>
              {code`fenix.ninja`}
            </a>
          </nav>
        </div>
        <OfflineStatus
          staleText={<span>{offline.aNewerVersionOf}</span>}
          reloadLabel={
            <>
              <RotateCw aria-hidden="true" />
              <span>{offline.reloadToUpdate}</span>
            </>
          }
          offlineNotice={
            <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 border-t border-line bg-warn-soft px-4 py-1.5 text-[13px] text-ink">
              <span className="flex shrink-0 [&>svg]:size-3.5">
                <WifiOff aria-hidden="true" />
              </span>
              <span>{offline.youAreOfflinePages}</span>
              <Link
                href="/offline/"
                className="font-medium text-accent-text underline underline-offset-2"
              >
                {offline.seeWhatIsSaved}
              </Link>
            </p>
          }
        />
      </header>
      <CategoryNav
        label={s.categories}
        items={categories.map((category) => ({
          id: category.id,
          label: category.short,
          hue: category.hue,
        }))}
      />
    </>
  );
}
