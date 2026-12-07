// 更新日志：电脑版是一整页铺开的版本段落，手机上那样会变成一条极长的滚动带。
// 手机版收成「一行一版」的折叠列表：先扫版本号、日期和一句话标题，想看细节再点开。
//
// 搜索框默认收起，只留顶栏一个放大镜——绝大多数人打开这页只是想看最新版改了什么。
// 一旦开始搜索，匹配到的版本默认展开，这样不用再一版一版点进去找命中的那句话。

import { useCallback, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';

import { APP_VERSION, APP_VERSION_LABEL } from '@/core/config/app';
import { CHANGELOGS } from '@/core/config/changelogs';
import type { ChangelogEntry } from '@/core/config/changelogs';
import { isChangelogOpen, setChangelogOpen } from '@/core/lib/changelog-expansion';
import {
  groupChangelogItems,
  isMajorVersion,
  matchesQuery,
  splitByQuery,
} from '@/core/lib/changelog-view';
import type { TextSegment } from '@/core/lib/changelog-view';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { useMobileBack } from '@/mobile/shell/use-mobile-back';
import { Icon } from '@/mobile/ui/icons';
import { Button, EmptyState, IconButton, Toggle } from '@/mobile/ui';

const searchInputStyle: CSSProperties = {
  background: 'var(--m-surface)',
  border: '1px solid var(--m-line-strong)',
  borderRadius: 'var(--m-r-sm)',
};

// 手机版版本号末尾带 m（0.1.1.0.m），用来和电脑版区分。老的三段号不加，
// 因为 0.1.0 那会儿还没有这个约定，硬加会改掉历史记录里的写法。
function versionText(version: string): string {
  return version.split('.').length >= 4 ? `${version}.m` : version;
}

export function ChangelogPage() {
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlightsOnly, setHighlightsOnly] = useState(false);
  /** 搜索时用户对某一版的显式收放，优先于「搜索默认展开」 */
  const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());
  /** 非搜索状态下的展开集合；默认展开当前版本 */
  const [open, setOpen] = useState<Set<string>>(() => new Set([latestVersionInitial()]));

  // 搜索框开着时返回先关搜索，不要退出页面
  useMobileBack(() => {
    if (searchOpen) {
      setSearchOpen(false);
      return true;
    }
    return false;
  }, searchOpen);

  const latestVersion = useMemo(() => {
    const matched = CHANGELOGS.find((entry) => entry.version === APP_VERSION);
    return (matched ?? CHANGELOGS[0])?.version ?? '';
  }, []);

  const searching = query.trim().length > 0;

  const shown = useMemo(() => {
    const rows = CHANGELOGS.map((entry) => {
      const group = groupChangelogItems(entry);
      const versionHit =
        searching && matchesQuery(`${entry.version} ${entry.title} ${entry.date}`, query);
      const highlights = searching
        ? group.highlights.filter((item) => matchesQuery(item, query))
        : group.highlights;
      const details = searching ? group.details.filter((item) => matchesQuery(item, query)) : group.details;
      return {
        entry,
        major: isMajorVersion(entry),
        versionHit,
        highlights,
        details: highlightsOnly ? [] : details,
        total: entry.items.length,
        hits: highlights.length + (highlightsOnly ? 0 : details.length),
      };
    });

    return rows.filter((row) => {
      if (searching && !row.versionHit) {
        if (row.hits === 0) return false;
        if (highlightsOnly && row.highlights.length === 0) return false;
      }
      if (!searching && highlightsOnly && row.highlights.length === 0) return false;
      return true;
    });
  }, [query, searching, highlightsOnly]);

  const isOpen = useCallback(
    (version: string): boolean => isChangelogOpen(version, open, searching, overrides),
    [open, searching, overrides],
  );

  const toggle = (version: string): void => {
    if (searching) {
      setOverrides((current) => {
        const next = new Map(current);
        next.set(version, !(current.get(version) ?? true));
        return next;
      });
      return;
    }
    setOpen((current) => setChangelogOpen(current, [version], !current.has(version)));
  };

  const allOpen = shown.length > 0 && shown.every((row) => isOpen(row.entry.version));

  const toggleAll = (): void => {
    const versions = shown.map((row) => row.entry.version);
    if (searching) {
      setOverrides((current) => {
        const next = new Map(current);
        for (const version of versions) next.set(version, !allOpen);
        return next;
      });
      return;
    }
    setOpen((current) => setChangelogOpen(current, versions, !allOpen));
  };

  const changeQuery = (next: string): void => {
    setQuery(next);
    setOverrides(new Map());
  };

  return (
    <>
      <MobileHeader
        title="更新日志"
        back
        subtitle={searching ? `${shown.length} 个版本命中` : `当前 ${APP_VERSION_LABEL}`}
        actions={
          <IconButton
            label={searchOpen ? '收起搜索' : '搜索'}
            active={searchOpen}
            onClick={() => {
              if (searchOpen) changeQuery('');
              setSearchOpen(!searchOpen);
            }}
          >
            {searchOpen ? <Icon.close size={20} /> : <Icon.search size={20} />}
          </IconButton>
        }
      />

      {searchOpen && (
        <div className="px-4 pb-2 pt-1">
          <div className="flex h-11 items-center gap-2 px-3" style={searchInputStyle}>
            <Icon.search size={17} color="var(--m-ink-3)" />
            <input
              autoFocus
              value={query}
              onChange={(event) => changeQuery(event.target.value)}
              placeholder="搜版本号、标题或改动内容"
              className="w-full bg-transparent text-[15px] outline-none"
              style={{ color: 'var(--m-ink)' }}
            />
            {query.length > 0 && (
              <button
                type="button"
                aria-label="清空"
                onClick={() => changeQuery('')}
                className="m-press flex h-7 w-7 items-center justify-center"
              >
                <Icon.close size={16} color="var(--m-ink-3)" />
              </button>
            )}
          </div>
        </div>
      )}

      <main className="m-page-in pt-2">
        <div className="flex items-center justify-between gap-2 px-4 pb-3">
          <div className="flex items-center gap-2">
            <Toggle checked={highlightsOnly} onChange={setHighlightsOnly} label="只看要点" />
            <span className="text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
              只看要点
            </span>
          </div>
          {shown.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              className="m-press text-[13px]"
              style={{ color: 'var(--m-copper)' }}
            >
              {allOpen ? '全部收起' : '全部展开'}
            </button>
          )}
        </div>

        {shown.length === 0 ? (
          <EmptyState
            icon={<Icon.scroll size={30} />}
            title="没有找到相关的改动"
            description={
              query.trim() ? `「${query.trim()}」在已发布的版本里没有命中。换个词试试。` : '还没有可以显示的版本。'
            }
            action={
              query.trim() ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    changeQuery('');
                    setHighlightsOnly(false);
                  }}
                >
                  清空筛选
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="grid gap-2 px-3">
            {shown.map((row) => (
              <VersionBlock
                key={row.entry.version}
                entry={row.entry}
                major={row.major}
                latest={row.entry.version === latestVersion}
                open={isOpen(row.entry.version)}
                searching={searching}
                query={query}
                highlights={row.highlights}
                details={row.details}
                total={row.total}
                versionHit={row.versionHit}
                onToggle={() => toggle(row.entry.version)}
              />
            ))}
          </div>
        )}

        <p className="px-4 pt-4 text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
          条目里的【要点】【细节】标记只用于分级，显示时已经去掉。
        </p>
      </main>

      <PageBottom extra={8} />
    </>
  );
}

interface VersionBlockProps {
  entry: ChangelogEntry;
  major: boolean;
  latest: boolean;
  open: boolean;
  searching: boolean;
  query: string;
  highlights: string[];
  details: string[];
  total: number;
  versionHit: boolean;
  onToggle: () => void;
}

function VersionBlock({
  entry,
  major,
  latest,
  open,
  searching,
  query,
  highlights,
  details,
  total,
  versionHit,
  onToggle,
}: VersionBlockProps) {
  const meta = searching
    ? versionHit
      ? '标题命中'
      : `${highlights.length + details.length} 项命中`
    : `${total} 项`;

  return (
    <section
      className="overflow-hidden"
      style={{
        background: 'var(--m-surface)',
        border: '1px solid var(--m-line)',
        borderRadius: 'var(--m-r-md)',
        boxShadow: open ? 'var(--m-shadow-1)' : 'none',
        transition: 'box-shadow var(--m-dur-2) var(--m-ease)',
      }}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="m-press flex w-full items-start gap-2.5 px-4 py-3 text-left"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="m-num text-[15px] font-semibold" style={{ color: 'var(--m-ink)' }}>
              v{versionText(entry.version)}
            </span>
            {latest && (
              <span
                className="rounded-full px-1.5 py-0.5 text-[10.5px] font-medium"
                style={{ background: 'var(--m-copper)', color: '#fff' }}
              >
                当前
              </span>
            )}
            {major && (
              <span
                className="rounded-full px-1.5 py-0.5 text-[10.5px]"
                style={{ background: 'var(--m-surface-2)', color: 'var(--m-ink-3)' }}
              >
                大版本
              </span>
            )}
            <span className="m-num text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              {entry.date}
            </span>
          </div>
          <p
            className="mt-1 text-[13.5px] leading-snug"
            style={{ color: 'var(--m-ink-2)' }}
          >
            <Highlighted text={entry.title} query={searching ? query : ''} />
          </p>
          <p className="mt-0.5 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
            {meta}
          </p>
        </div>
        <span
          className="mt-0.5 shrink-0"
          style={{
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform var(--m-dur-2) var(--m-ease)',
          }}
        >
          <Icon.chevronDown size={18} color="var(--m-ink-3)" />
        </span>
      </button>

      {open && (
        <div
          className="px-4 pb-3.5"
          style={{ borderTop: '1px solid var(--m-line)', paddingTop: 10 }}
        >
          {searching && versionHit && highlights.length + details.length === 0 && (
            <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              这一版只是标题或日期命中了「{query.trim()}」，条目里没有对应文字。
            </p>
          )}

          {highlights.length > 0 && (
            <div>
              <p className="m-eyebrow" style={{ color: 'var(--m-ink-3)' }}>
                这一版最值得看的
              </p>
              <ul className="mt-1.5 grid gap-2">
                {highlights.map((item, index) => (
                  <li key={item} className="flex items-start gap-2">
                    <span
                      className="m-num mt-px flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
                      style={{ background: 'var(--m-copper-soft)', color: 'var(--m-copper-ink)' }}
                    >
                      {index + 1}
                    </span>
                    <span className="text-[13px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
                      <Highlighted text={item} query={searching ? query : ''} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {details.length > 0 && (
            <div className={highlights.length > 0 ? 'mt-3' : undefined}>
              <p className="m-eyebrow" style={{ color: 'var(--m-ink-3)' }}>
                其他改动
              </p>
              <ul className="mt-1.5 grid gap-1.5">
                {details.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <span
                      className="mt-[7px] h-1 w-1 shrink-0 rounded-full"
                      style={{ background: 'var(--m-line-strong)' }}
                    />
                    <span className="text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
                      <Highlighted text={item} query={searching ? query : ''} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** 把命中的词标出来；没搜索时原样输出，不加任何包装 */
function Highlighted({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>;
  const segments: TextSegment[] = splitByQuery(text, query);
  return (
    <>
      {segments.map((segment, index) =>
        segment.match ? (
          <mark
            key={`${segment.text}-${index}`}
            style={{
              background: 'var(--m-copper-soft)',
              color: 'var(--m-copper-ink)',
              borderRadius: 2,
              padding: '0 1px',
            }}
          >
            {segment.text}
          </mark>
        ) : (
          <span key={`${segment.text}-${index}`}>{segment.text}</span>
        ),
      )}
    </>
  );
}

/** 首屏默认展开当前版本；放在组件外，避免 useState 初始化时引用未定义变量 */
function latestVersionInitial(): string {
  return (CHANGELOGS.find((entry) => entry.version === APP_VERSION) ?? CHANGELOGS[0])?.version ?? '';
}
