// 文案实验室（手机版）。
//
// 电脑版一次并排打四种写法，是因为桌上横向放得下四栏、好坏一眼可比。
// 手机上四栏会被压成四条细柱，正文根本读不了，所以改成「一次一种、按需追加」：
// 默认只调一次模型，不满意再点「再试一种风格」，最多留四张卡上下叠着比。
// 「这里的试写不会存进项目」放在最上面——生成完不落库，是这个页面的前提。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import {
  DEFAULT_NARRATIVE_STYLE,
  DEFAULT_STORY_LENGTH,
  DEFAULT_TITLE_STYLE,
  NARRATIVE_STYLES,
  STORY_LENGTHS,
  TITLE_STYLES,
} from '@/core/config/styles';
import { analyzePhotoLocally, analyzePhotoWithDescription } from '@/core/lib/ai/client';
import { AssetRepository, PhotoRepository } from '@/core/lib/db';
import { formatDuration } from '@/core/lib/utils';
import type {
  NarrativeStyle,
  Photo,
  PhotoAnalysis,
  StoryLength,
  TitleStyle,
} from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { useMobileBack } from '@/mobile/shell/use-mobile-back';
import { Button, Chip, EmptyState, Segmented, Sheet, Spinner, TextField, useToast } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';
import { PhotoTile, SectionTitle } from '@/mobile/components/common';
import { useAssetUrl } from '@/mobile/support/asset-url';

/** 最多留四张卡：再多手机上一屏就翻不完了，也失去「比」的意义 */
const MAX_CARDS = 4;

interface Draft {
  id: string;
  narrative: NarrativeStyle;
  titleStyle: TitleStyle;
  narrativeLabel: string;
  titleLabel: string;
  analysis: PhotoAnalysis;
  ms: number;
}

export function LabPage() {
  const navigate = useNavigate();
  const toast = useToast();

  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [photoId, setPhotoId] = useState<string>('');
  const [pickerOpen, setPickerOpen] = useState(false);

  // 照片选择器开着时返回先关它
  useMobileBack(() => {
    if (pickerOpen) {
      setPickerOpen(false);
      return true;
    }
    return false;
  }, pickerOpen);

  const [narrative, setNarrative] = useState<NarrativeStyle>(DEFAULT_NARRATIVE_STYLE);
  const [titleStyle, setTitleStyle] = useState<TitleStyle>(DEFAULT_TITLE_STYLE);
  const [storyLength, setStoryLength] = useState<StoryLength>(DEFAULT_STORY_LENGTH);
  const [note, setNote] = useState('');

  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const startedRef = useRef(0);
  const seqRef = useRef(0);

  useEffect(() => {
    void (async () => {
      try {
        const list = await PhotoRepository.listAll();
        setPhotos(list);
        setPhotoId((current) => current || list[0]?.id || '');
      } catch (err) {
        toast('读不到照片', (err as Error).message, 'bad');
        setPhotos([]);
      }
    })();
  }, [toast]);

  // 生成时按秒跳一下数字，用户才知道它没卡死（手机上要等半分钟）
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => setElapsed(Date.now() - startedRef.current), 500);
    return () => window.clearInterval(timer);
  }, [busy]);

  const photo = useMemo(() => photos?.find((item) => item.id === photoId), [photos, photoId]);
  const previewUrl = useAssetUrl(photo?.id, 'preview');

  const narrativeOption = NARRATIVE_STYLES.find((item) => item.id === narrative) ?? NARRATIVE_STYLES[0]!;
  const titleOption = TITLE_STYLES.find((item) => item.id === titleStyle) ?? TITLE_STYLES[0]!;

  const run = useCallback(
    async (angle: { narrative: NarrativeStyle; titleStyle: TitleStyle }) => {
      if (!photo || busy) return;
      if (drafts.length >= MAX_CARDS) {
        toast('已经四张了', '先决定用哪一张，或者换张照片重来', 'info');
        return;
      }

      const narrativeLabel =
        NARRATIVE_STYLES.find((item) => item.id === angle.narrative)?.label ?? '未命名';
      const titleLabel = TITLE_STYLES.find((item) => item.id === angle.titleStyle)?.label ?? '未命名';
      const options = {
        titleStyle: angle.titleStyle,
        narrativeStyle: angle.narrative,
        storyLength,
        existingTitles: drafts.map((item) => item.analysis.title),
      };

      setError(null);
      setBusy(true);
      startedRef.current = Date.now();
      setElapsed(0);

      try {
        const trimmed = note.trim();
        const asset =
          (await AssetRepository.get(photo.id, 'ai')) ??
          (await AssetRepository.get(photo.id, 'preview')) ??
          (await AssetRepository.get(photo.id, 'original'));

        let result;
        if (asset) {
          result = await analyzePhotoLocally(
            photo.id,
            asset.blob,
            asset.mime || photo.mimeType || 'image/jpeg',
            undefined,
            options,
          );
        } else if (trimmed) {
          // 原图被清理过、但用户写了画面说明时，走纯文本通路照样能写；
          // 这条兜底只在读不到图片时启用，正常情况仍然让模型看图。
          result = await analyzePhotoWithDescription(photo.id, trimmed, undefined, options);
        } else {
          setError('读不到这张照片的图片数据，可能原图已被清理。在下面写一句画面说明，也能继续写。');
          toast('读不到图片数据', '可以写一句画面说明，或换一张照片', 'bad');
          return;
        }

        if (!result.ok) {
          // error.message 已经在 PHOTO_ERROR_LABELS 里翻成了中文，不必再包一层
          setError(result.error.message);
          return;
        }

        seqRef.current += 1;
        const nextDraft: Draft = {
          id: `draft-${seqRef.current}`,
          narrative: angle.narrative,
          titleStyle: angle.titleStyle,
          narrativeLabel,
          titleLabel,
          analysis: result.analysis,
          ms: Date.now() - startedRef.current,
        };
        setDrafts((prev) => (prev.length >= MAX_CARDS ? prev : [...prev, nextDraft]));
      } catch (err) {
        setError((err as Error).message || '生成失败，请重试。');
      } finally {
        setBusy(false);
      }
    },
    [busy, drafts, note, photo, storyLength, toast],
  );

  /** 换一种还没试过的叙事风格；五种都试过了就沿用当前选择 */
  const pickNextAngle = useCallback((): { narrative: NarrativeStyle; titleStyle: TitleStyle } => {
    const used = new Set(drafts.map((item) => item.narrative));
    const fresh = NARRATIVE_STYLES.find((item) => !used.has(item.id));
    return { narrative: fresh?.id ?? narrative, titleStyle };
  }, [drafts, narrative, titleStyle]);

  const copyDraft = useCallback(
    async (draft: Draft) => {
      const text = `${draft.analysis.title}\n\n${draft.analysis.story}`.trim();
      const ok = await writeClipboard(text);
      toast(
        ok ? '已复制' : '复制没成功',
        ok ? '标题和正文都在剪贴板里' : '这个环境不给写剪贴板，长按正文自己选一段',
        ok ? 'good' : 'bad',
      );
    },
    [toast],
  );

  const canWrite = Boolean(photo) && !busy && drafts.length < MAX_CARDS;

  return (
    <>
      <MobileHeader
        large
        back
        title="文案实验室"
        subtitle="同一张照片，换几种写法比一比"
        actions={
          <Button
            size="sm"
            variant="ghost"
            icon={<Icon.refresh size={17} />}
            disabled={drafts.length === 0}
            onClick={() => {
              setDrafts([]);
              setError(null);
            }}
          >
            清空
          </Button>
        }
      />

      <main className="m-page-in">
        {/* 前提先说清楚：这里生成的东西一个字都不会进项目 */}
        <div
          className="mx-4 mt-3 flex items-start gap-2 px-3 py-2.5"
          style={{ background: 'var(--m-copper-soft)', borderRadius: 'var(--m-r-sm)' }}
        >
          <span className="mt-0.5 shrink-0" style={{ color: 'var(--m-copper-ink)' }}>
            <Icon.info size={16} />
          </span>
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--m-copper-ink)' }}>
            这里的试写不会存进项目。满意的那一版，回工作台重新生成才会落库。
          </p>
        </div>

        {photos === null ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : photos.length === 0 ? (
          <EmptyState
            icon={<Icon.flask size={26} />}
            title="还没有照片"
            description="实验室是拿已有照片试写法的，先去建一个项目放进照片。"
            action={
              <Button variant="primary" onClick={() => navigate(ROUTES.projects)}>
                去建项目
              </Button>
            }
          />
        ) : (
          <>
            {/* 选中的那张：手机上一定要看见照片本身，光看文件名判断不了是哪张 */}
            <div className="mt-4 flex items-center gap-3 px-4">
              <div
                className="shrink-0 overflow-hidden"
                style={{ width: 72, height: 72, borderRadius: 'var(--m-r-sm)', background: 'var(--m-surface-2)' }}
              >
                {previewUrl ? <img src={previewUrl} alt="" className="m-photo" /> : null}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14.5px] font-medium" style={{ color: 'var(--m-ink)' }}>
                  {photo?.analysis?.title || photo?.fileName || '未选择照片'}
                </div>
                <div className="mt-0.5 truncate text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
                  {photo ? `${photo.width} × ${photo.height}` : '—'}
                </div>
              </div>
              <Button size="sm" onClick={() => setPickerOpen(true)}>
                换一张
              </Button>
            </div>

            <div className="mt-5">
              <SectionTitle title="叙事风格" hint={narrativeOption.note} />
              <div className="flex flex-wrap gap-2 px-4">
                {NARRATIVE_STYLES.map((option) => (
                  <Chip
                    key={option.id}
                    active={option.id === narrative}
                    onClick={() => setNarrative(option.id)}
                  >
                    {option.label}
                  </Chip>
                ))}
              </div>
            </div>

            <div className="mt-5">
              <SectionTitle title="标题风格" hint={titleOption.note} />
              <div className="flex flex-wrap gap-2 px-4">
                {TITLE_STYLES.map((option) => (
                  <Chip
                    key={option.id}
                    active={option.id === titleStyle}
                    onClick={() => setTitleStyle(option.id)}
                  >
                    {option.label}
                  </Chip>
                ))}
              </div>
            </div>

            <div className="mt-5 px-4">
              <SectionTitle title="故事字数" />
              <Segmented
                value={storyLength}
                onChange={setStoryLength}
                options={STORY_LENGTHS.map((option) => ({
                  value: option.id,
                  // 配置里的 label 是「短（80–120 字）」，三段并排塞不下，取前两个字
                  label: option.label.split('（')[0] ?? option.label,
                }))}
              />
              <p className="mt-1.5 px-1 text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
                {STORY_LENGTHS.find((option) => option.id === storyLength)?.label ?? ''}
              </p>
            </div>

            <div className="mt-5 px-4">
              <TextField
                label="这张照片的说明（可选）"
                value={note}
                onChange={setNote}
                placeholder="原图读不到时，写一句画面内容也能继续写。"
                multiline
                rows={3}
                maxLength={300}
              />
              <p className="mt-1.5 px-1 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
                正常情况让模型看图，这段话只在读不到原图时当画面描述用。
              </p>
            </div>

            <div className="mt-5 px-4">
              <Button
                block
                size="lg"
                variant="primary"
                loading={busy}
                disabled={!canWrite}
                icon={<Icon.sparkles size={18} />}
                onClick={() => void run({ narrative, titleStyle })}
              >
                {drafts.length === 0 ? '写一版' : '再写这个风格'}
              </Button>
              {busy && (
                <p
                  className="m-num mt-2 flex items-center justify-center gap-1.5 text-[12px]"
                  style={{ color: 'var(--m-ink-3)' }}
                >
                  <Spinner size={12} /> 已等 {formatDuration(elapsed)} · 一次调用通常 20–60 秒，别退出这一页
                </p>
              )}
            </div>

            {error && (
              <div
                className="mx-4 mt-3 flex items-start gap-2 px-3 py-2.5"
                style={{ background: 'var(--m-bad-a12)', borderRadius: 'var(--m-r-sm)' }}
              >
                <span className="mt-0.5 shrink-0" style={{ color: 'var(--m-bad)' }}>
                  <Icon.warning size={16} />
                </span>
                <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--m-bad)' }}>
                  {error}
                </p>
              </div>
            )}

            {drafts.length > 0 && (
              <div className="mt-6">
                <SectionTitle
                  title={`已写 ${drafts.length} 版`}
                  hint={drafts.length < MAX_CARDS ? `还可以再试 ${MAX_CARDS - drafts.length} 次` : '满了，先挑一版'}
                />
                <div className="flex flex-col gap-3 px-4">
                  {drafts.map((draft) => (
                    <DraftCard key={draft.id} draft={draft} onCopy={() => void copyDraft(draft)} />
                  ))}
                </div>

                {drafts.length < MAX_CARDS && (
                  <div className="mt-3 px-4">
                    <Button block disabled={busy || !photo} onClick={() => void run(pickNextAngle())}>
                      再试一种风格
                    </Button>
                  </div>
                )}
              </div>
            )}

            <p className="mt-6 px-4 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              四张卡里的写法彼此不同：风格标签写着各自用的叙事与标题路子，读不出差别就说明这张照片还没什么可说。
            </p>
          </>
        )}

        <PageBottom extra={8} />
      </main>

      <Sheet open={pickerOpen} onClose={() => setPickerOpen(false)} title="选一张照片" subtitle="只在这台设备上取图">
        <div className="grid grid-cols-3 gap-1.5 pb-4">
          {(photos ?? []).map((item) => (
            <PhotoTile
              key={item.id}
              photo={item}
              size="auto"
              aspect="1 / 1"
              onOpen={() => {
                setPhotoId(item.id);
                setDrafts([]);
                setError(null);
                setPickerOpen(false);
              }}
            />
          ))}
        </div>
      </Sheet>
    </>
  );
}

function DraftCard({ draft, onCopy }: { draft: Draft; onCopy: () => void }) {
  return (
    <article
      className="p-4"
      style={{
        background: 'var(--m-surface)',
        border: '1px solid var(--m-line)',
        borderRadius: 'var(--m-r-md)',
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip tone="copper">{draft.narrativeLabel}</Chip>
        <Chip>{draft.titleLabel}</Chip>
        <span className="m-num ml-auto text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
          {formatDuration(draft.ms)}
        </span>
      </div>

      <h3 className="m-title mt-3 text-[18px] leading-snug" style={{ color: 'var(--m-ink)' }}>
        {draft.analysis.title}
      </h3>
      <p className="mt-2 whitespace-pre-wrap text-[14px] leading-[1.75]" style={{ color: 'var(--m-ink-2)' }}>
        {draft.analysis.story}
      </p>

      {draft.analysis.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {draft.analysis.tags.slice(0, 4).map((tag) => (
            <span key={tag} className="text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              #{tag}
            </span>
          ))}
        </div>
      )}

      <div className="mt-3 flex justify-end">
        <Button size="sm" variant="ghost" icon={<Icon.copy size={16} />} onClick={onCopy}>
          复制
        </Button>
      </div>
    </article>
  );
}

/** 写剪贴板：Capacitor 侧没装 clipboard 插件，先试标准 API，再退回老办法 */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '0';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}
