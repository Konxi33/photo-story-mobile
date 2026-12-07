// 设置页：手机上最怕的是「一屏塞二十个控件」。
//
// 电脑版是「左侧目录 + 12 个长段」，一屏能看到全部说明文字；手机上那样会变成
// 一条几百行的滚动列表，改一个开关要翻三屏，还找不到自己刚改的东西。
// 所以手机版改成：分组卡片里只放「当前值」，需要多字段编辑的点进去用一个全屏抽屉改，
// 抽屉底部一个「保存」。列表负责「看清现状 + 快速开关」，抽屉负责「认真改」。
//
// 手机端删掉了桌面专属项（重载界面、开发者工具、导出目录、卸载、检查更新 exe 之类），
// 因为这里根本没有一个能被这些东西影响的桌面进程。
// 唯一补回来的是「检查更新」：手机版自己从 Gitee 拉新版 APK 并调起系统安装器。

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import {
  AI_PRESETS,
  APP_VERSION_LABEL,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  DEFAULT_AI_PROVIDER,
  DEFAULT_IMAGE_DETAIL,
  DEFAULT_MAX_TOKENS,
  DEFAULT_REASONING,
  DEFAULT_TEMPERATURE,
  MAX_CONCURRENCY,
  MAX_RETRIES,
  MAX_TIMEOUT_MS,
  MIN_CONCURRENCY,
  MIN_TIMEOUT_MS,
  ROUTES,
} from '@/core/config/app';
import {
  NARRATIVE_STYLES,
  STORY_LENGTHS,
  TITLE_RANGES,
  TITLE_STYLES,
  clampTitleRange,
  getNarrativeStyle,
  getStoryLength,
  getTitleStyle,
  styleExamples,
} from '@/core/config/styles';
import { clampMaxTokens, getPublicConfig, readAiConfig, testConnection, writeAiConfig } from '@/core/lib/ai/server';
import type { AiConfigInternal } from '@/core/lib/ai/server';
import { FRAME_PRESETS } from '@/core/lib/export/frame';
import { DEFAULT_MOTION, MOTION_LEVELS, applyMotion } from '@/core/lib/motion-prefs';
import { detectPerfMode, readPerfPreference, setPerfMode } from '@/mobile/support/perf';
import type { PerfMode } from '@/mobile/support/perf';
import { clamp } from '@/core/lib/utils';
import type {
  AiConfigPublic,
  AiProvider,
  AppSettings,
  FontFamily,
  FrameStyle,
  ImageDetailLevel,
  MotionLevel,
  NarrativeStyle,
  ReasoningLevel,
  SettingsUpdateRequest,
  StoryLength,
  ThemeMode,
  TitleRange,
  TitleStyle,
} from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { Icon } from '@/mobile/ui/icons';
import {
  Button,
  Chip,
  IconButton,
  Segmented,
  SelectSheet,
  SettingRow,
  Sheet,
  Slider,
  Spinner,
  TextField,
  Toggle,
  useToast,
} from '@/mobile/ui';
import { CardGroup } from '@/mobile/components/common';
import { AutoCheckToggle, UpdateSheet, useUpdateBadge } from '@/mobile/components/update-sheet';
import { applyAppearance, readAppearance, resolveDark } from '@/mobile/support/appearance';
import { broadcastSettings, useAppSettings } from '@/mobile/support/app-settings';
import { FONT_SCALES, applyTextZoom } from '@/mobile/platform/screen';

const PROVIDER_LABEL: Record<AiProvider, string> = {
  deepseek: 'DeepSeek',
  zhipu: '智谱',
  custom: '自定义',
};

const REASONING_LABEL: Record<ReasoningLevel, string> = { off: '关闭', low: '低', high: '高' };
const DETAIL_LABEL: Record<ImageDetailLevel, string> = { high: '原图', low: '512px' };
const THEME_LABEL: Record<ThemeMode, string> = { system: '跟随系统', light: '浅色', dark: '深色' };
const FONT_LABEL: Record<FontFamily, string> = { round: '圆体', system: '系统', song: '宋体' };
const START_LABEL: Record<'home' | 'projects' | 'keep', string> = {
  home: '主页',
  projects: '项目',
  keep: '上次退出时的页面',
};

const PREVIEW_EDGES = [480, 640, 800, 960] as const;
const AI_EDGES = [512, 768, 1024, 1280, 1600] as const;

type FullSheet = 'model' | 'style' | 'params' | null;
type Picker = 'motion' | 'frame' | 'preview' | 'aiEdge' | 'start' | null;

/** 上次检查更新距今多久，写成人话（设置页「检查更新」行的说明） */
function describeCheckedAt(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (!Number.isFinite(diff) || diff < 0) return '刚刚';
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  return `${Math.floor(diff / day)} 天前`;
}

/** 模型抽屉里的草稿：全屏抽屉关闭后再点开要能回到已保存的值 */
interface ModelDraft {
  provider: AiProvider;
  baseURL: string;
  model: string;
  temperature: number;
  maxTokens: number;
  reasoning: ReasoningLevel;
  imageDetail: ImageDetailLevel;
  apiKey: string;
  showKey: boolean;
}

export function SettingsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { settings, loading, update } = useAppSettings();

  const [ai, setAi] = useState<AiConfigPublic | null>(null);
  const [sheet, setSheet] = useState<FullSheet>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const [updateOpen, setUpdateOpen] = useState(false);
  const badge = useUpdateBadge();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [draft, setDraft] = useState<ModelDraft>({
    provider: DEFAULT_AI_PROVIDER,
    baseURL: DEFAULT_AI_BASE_URL,
    model: DEFAULT_AI_MODEL,
    temperature: DEFAULT_TEMPERATURE,
    maxTokens: DEFAULT_MAX_TOKENS,
    reasoning: DEFAULT_REASONING,
    imageDetail: DEFAULT_IMAGE_DETAIL,
    apiKey: '',
    showKey: false,
  });

  const [draftTitleStyle, setDraftTitleStyle] = useState<TitleStyle>('scene');
  const [draftRange, setDraftRange] = useState<TitleRange>({ min: 2, max: 8 });
  const [draftNarrative, setDraftNarrative] = useState<NarrativeStyle>('essay');
  const [draftLength, setDraftLength] = useState<StoryLength>('medium');

  const [draftConcurrency, setDraftConcurrency] = useState(3);
  const [draftTimeout, setDraftTimeout] = useState(90);
  const [draftRetries, setDraftRetries] = useState(2);

  const themeMode: ThemeMode = settings.themeMode ?? 'system';
  const fontFamily: FontFamily = settings.fontFamily ?? 'round';
  const textZoom = settings.textZoom ?? 100;
  const motionLevel: MotionLevel = (settings.motion ?? DEFAULT_MOTION).level;
  const titleRange = clampTitleRange(settings.titleRange);
  const titleStyle = settings.titleStyle ?? 'scene';
  const narrativeStyle = settings.narrativeStyle ?? 'essay';
  const storyLength = settings.storyLength ?? 'medium';
  const defaultFrame: FrameStyle = settings.defaultFrame ?? 'none';

  // 流畅度：'auto' 表示没手动设过，值交给自动判定
  const [perfChoice, setPerfChoice] = useState<PerfMode | 'auto'>(() => readPerfPreference() ?? 'auto');
  const detectedMode = useMemo(() => detectPerfMode(), []);
  const perfMode: PerfMode | 'auto' = perfChoice === 'auto' ? detectedMode : perfChoice;

  const loadAi = useCallback(async (): Promise<void> => {
    try {
      setAi(await getPublicConfig());
    } catch (error) {
      toast('读取模型配置失败', (error as Error).message, 'bad');
    }
  }, [toast]);

  useEffect(() => {
    void loadAi();
  }, [loadAi]);

  /** 外观（明暗 / 玻璃 / 字体）要立刻落到 <html> 上，不等用户离开页面 */
  const applyLook = (next: AppSettings): void => {
    const mode: ThemeMode = next.themeMode ?? 'system';
    const previous = readAppearance();
    applyAppearance({
      darkMode: resolveDark(mode, previous.darkMode),
      themeMode: mode,
      glass: next.glass ?? false,
      glassBlur: next.glassBlur ?? previous.glassBlur,
      fontFamily: next.fontFamily ?? 'round',
    });
  };

  const commit = async (
    patch: Partial<AppSettings>,
    scope?: 'appearance' | 'motion',
  ): Promise<AppSettings> => {
    const next = await update(patch);
    broadcastSettings(next);
    if (scope === 'appearance') applyLook(next);
    if (scope === 'motion') applyMotion(next.motion ?? DEFAULT_MOTION);
    return next;
  };

  const savePatch = async (
    patch: Partial<AppSettings>,
    scope?: 'appearance' | 'motion',
  ): Promise<void> => {
    try {
      await commit(patch, scope);
      toast('已保存', undefined, 'good');
    } catch (error) {
      toast('保存失败', (error as Error).message, 'bad');
    }
  };

  const openModelSheet = (): void => {
    const base = ai;
    setDraft({
      provider: base?.provider ?? DEFAULT_AI_PROVIDER,
      baseURL: base?.baseURL ?? DEFAULT_AI_BASE_URL,
      model: base?.model ?? DEFAULT_AI_MODEL,
      temperature: base?.temperature ?? DEFAULT_TEMPERATURE,
      maxTokens: base?.maxTokens ?? DEFAULT_MAX_TOKENS,
      reasoning: base?.reasoning ?? DEFAULT_REASONING,
      imageDetail: base?.imageDetail ?? DEFAULT_IMAGE_DETAIL,
      apiKey: '',
      showKey: false,
    });
    setTestResult(null);
    setSheet('model');
  };

  const openStyleSheet = (): void => {
    setDraftTitleStyle(titleStyle);
    setDraftRange(titleRange);
    setDraftNarrative(narrativeStyle);
    setDraftLength(storyLength);
    setSheet('style');
  };

  const openParamsSheet = (): void => {
    setDraftConcurrency(settings.concurrency);
    setDraftTimeout(Math.round(settings.timeoutMs / 1000));
    setDraftRetries(settings.maxRetries);
    setSheet('params');
  };

  const pickProvider = (next: AiProvider): void => {
    if (next === 'custom') {
      setDraft((current) => ({ ...current, provider: next }));
      return;
    }
    const preset = AI_PRESETS[next];
    setDraft((current) => ({
      ...current,
      provider: next,
      baseURL: preset.baseURL,
      model: preset.model,
      maxTokens: preset.maxTokens,
    }));
  };

  const handleTest = async (): Promise<void> => {
    if (testing) return;
    const typed = draft.apiKey.trim();
    let stored: AiConfigInternal | null = null;
    try {
      stored = await readAiConfig();
    } catch {
      stored = null;
    }
    const apiKey = typed || stored?.apiKey || '';
    if (!apiKey) {
      setTestResult({ ok: false, text: '还没有密钥：填一个 Key 再测' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testConnection({
        provider: draft.provider,
        baseURL: draft.baseURL.trim(),
        model: draft.model.trim(),
        temperature: draft.temperature,
        maxTokens: clampMaxTokens(draft.provider, draft.baseURL.trim(), draft.maxTokens),
        visionEnabled: stored?.visionEnabled ?? true,
        reasoning: draft.reasoning,
        imageDetail: draft.imageDetail,
        apiKey,
        updatedAt: Date.now(),
      });
      if (result.ok) {
        setTestResult({
          ok: true,
          text: `连接正常 · ${result.model ?? draft.model} · ${result.latencyMs ?? 0} ms`,
        });
      } else {
        setTestResult({ ok: false, text: result.message ?? '连接失败，检查地址与密钥' });
      }
    } catch (error) {
      setTestResult({ ok: false, text: (error as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveAi = async (): Promise<void> => {
    if (saving) return;
    const baseURL = draft.baseURL.trim();
    const model = draft.model.trim();
    if (!baseURL || !model) {
      toast('地址和模型名不能为空', undefined, 'bad');
      return;
    }
    setSaving(true);
    try {
      const patch: SettingsUpdateRequest = {
        provider: draft.provider,
        baseURL,
        model,
        temperature: draft.temperature,
        reasoning: draft.reasoning,
        imageDetail: draft.imageDetail,
        maxTokens: clampMaxTokens(draft.provider, baseURL, draft.maxTokens),
      };
      // 留空表示「不修改」：写空串会把已存的 Key 删掉
      if (draft.apiKey.trim()) patch.apiKey = draft.apiKey.trim();
      await writeAiConfig(patch);
      setAi(await getPublicConfig());
      setDraft((current) => ({ ...current, apiKey: '', showKey: false }));
      setSheet(null);
      toast('模型设置已保存', '下一次生成时生效', 'good');
    } catch (error) {
      toast('保存失败', (error as Error).message, 'bad');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStyle = async (): Promise<void> => {
    setSaving(true);
    try {
      await commit({
        titleStyle: draftTitleStyle,
        titleRange: clampTitleRange(draftRange),
        narrativeStyle: draftNarrative,
        storyLength: draftLength,
      });
      setSheet(null);
      toast('生成风格已保存', '下次生成照片文案时按新风格写', 'good');
    } catch (error) {
      toast('保存失败', (error as Error).message, 'bad');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveParams = async (): Promise<void> => {
    setSaving(true);
    try {
      await commit({
        concurrency: clamp(Math.round(draftConcurrency), MIN_CONCURRENCY, MAX_CONCURRENCY),
        timeoutMs: clamp(Math.round(draftTimeout) * 1000, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS),
        maxRetries: clamp(Math.round(draftRetries), 0, MAX_RETRIES),
      });
      setSheet(null);
      toast('生成参数已保存', undefined, 'good');
    } catch (error) {
      toast('保存失败', (error as Error).message, 'bad');
    } finally {
      setSaving(false);
    }
  };

  const aiSummary = useMemo(() => {
    if (!ai) return '模型配置读取中…';
    return `${PROVIDER_LABEL[ai.provider]} · ${ai.model}`;
  }, [ai]);

  const hasPresetRange =
    TITLE_RANGES.find((item) => item.min === draftRange.min && item.max === draftRange.max)?.id ?? null;

  const chevron = <Icon.chevronRight size={17} color="var(--m-ink-3)" />;

  if (loading) {
    return (
      <>
        <MobileHeader large title="设置" subtitle="读取中…" />
        <div className="flex justify-center py-16">
          <Spinner size={22} />
        </div>
      </>
    );
  }

  return (
    <>
      <MobileHeader
        large
        title="设置"
        subtitle={aiSummary}
        actions={
          <IconButton label="模型与密钥" onClick={openModelSheet}>
            <Icon.bolt size={20} />
          </IconButton>
        }
      />

      <main className="m-page-in grid gap-4 pt-3">
        <CardGroup title="模型与密钥">
          <SettingRow
            title="服务商"
            description={ai ? `${PROVIDER_LABEL[ai.provider]} · ${ai.baseURL}` : '尚未读取到配置'}
            control={chevron}
            onClick={openModelSheet}
          />
          <SettingRow
            title="API Key"
            description={
              ai?.hasKey
                ? `已配置 ${ai.keyHint ?? ''}${ai.keySource === 'builtin' ? ' · 内置密钥' : ''}`
                : '尚未配置，生成前需要填写'
            }
            control={chevron}
            onClick={openModelSheet}
          />
          <SettingRow
            title="温度与输出"
            description={
              ai
                ? `温度 ${ai.temperature.toFixed(2)} · 最多 ${ai.maxTokens} token · 推理${REASONING_LABEL[ai.reasoning]}`
                : '—'
            }
            control={chevron}
            onClick={openModelSheet}
            last
          />
        </CardGroup>

        <CardGroup title="生成风格">
          <SettingRow
            title="标题写法"
            description={`${getTitleStyle(titleStyle).label} · ${getTitleStyle(titleStyle).note}`}
            control={chevron}
            onClick={openStyleSheet}
          />
          <SettingRow
            title="标题字数"
            description={titleRangeLabelSafe(titleRange)}
            control={chevron}
            onClick={openStyleSheet}
          />
          <SettingRow
            title="叙事口吻"
            description={getNarrativeStyle(narrativeStyle).label}
            control={chevron}
            onClick={openStyleSheet}
          />
          <SettingRow
            title="篇幅"
            description={getStoryLength(storyLength).label}
            control={chevron}
            onClick={openStyleSheet}
          />
          <SettingRow
            title="评分引擎"
            description={settings.scoreEngine === 'local' ? '本地像素评分，不联网' : 'AI 主观判断'}
            control={
              <div style={{ width: 132 }}>
                <Segmented
                  size="sm"
                  value={settings.scoreEngine ?? 'ai'}
                  options={[
                    { value: 'ai', label: 'AI' },
                    { value: 'local', label: '本地' },
                  ]}
                  onChange={(next) => {
                    void savePatch({ scoreEngine: next });
                  }}
                />
              </div>
            }
            last
          />
        </CardGroup>

        <CardGroup title="生成参数">
          <SettingRow
            title="并发与超时"
            description={`同时 ${settings.concurrency} 张 · 单张超时 ${Math.round(settings.timeoutMs / 1000)} 秒 · 失败重试 ${settings.maxRetries} 次`}
            control={chevron}
            onClick={openParamsSheet}
          />
          <SettingRow
            title="AI 读图精度"
            description={
              ai?.imageDetail === 'low'
                ? '压缩到 512px，省 token，细节可能看漏'
                : '按原图细节识别，更准也更费 token'
            }
            control={
              <div style={{ width: 132 }}>
                <Segmented
                  size="sm"
                  value={ai?.imageDetail ?? 'high'}
                  options={[
                    { value: 'high', label: '原图' },
                    { value: 'low', label: '省 token' },
                  ]}
                  onChange={(next) => {
                    void (async () => {
                      try {
                        await writeAiConfig({ imageDetail: next });
                        setAi(await getPublicConfig());
                        toast('已保存', `读图精度改为 ${DETAIL_LABEL[next]}`, 'good');
                      } catch (error) {
                        toast('保存失败', (error as Error).message, 'bad');
                      }
                    })();
                  }}
                />
              </div>
            }
            last
          />
        </CardGroup>

        <CardGroup title="外观">
          <SettingRow
            title="主题"
            description={
              themeMode === 'system'
                ? '跟随系统时，手机切夜间模式这里会自动跟着变'
                : `固定为${THEME_LABEL[themeMode]}，不跟随系统`
            }
            control={
              <div style={{ width: 168 }}>
                <Segmented
                  size="sm"
                  value={themeMode}
                  options={[
                    { value: 'system', label: '跟随' },
                    { value: 'light', label: '浅色' },
                    { value: 'dark', label: '深色' },
                  ]}
                  onChange={(next) => {
                    void savePatch(
                      { themeMode: next, darkMode: next === 'dark' },
                      'appearance',
                    );
                  }}
                />
              </div>
            }
          />
          <SettingRow
            title="字体"
            description={`当前 ${FONT_LABEL[fontFamily]}，宋体更适合长文阅读，圆体更轻`}
            control={
              <div style={{ width: 168 }}>
                <Segmented
                  size="sm"
                  value={fontFamily}
                  options={[
                    { value: 'round', label: '圆体' },
                    { value: 'system', label: '系统' },
                    { value: 'song', label: '宋体' },
                  ]}
                  onChange={(next) => {
                    void savePatch({ fontFamily: next }, 'appearance');
                  }}
                />
              </div>
            }
          />
          <SettingRow
            title="文字大小"
            description={
              textZoom === 100
                ? '标准。调大只放大文字、卡片尺寸不变；系统「字体大小」不会影响这里'
                : `已放大到 ${textZoom}%，只放大文字，布局不会挤`
            }
            control={
              <div style={{ width: 168 }}>
                <Segmented
                  size="sm"
                  value={String(textZoom)}
                  options={FONT_SCALES.map((size) => ({
                    value: String(size),
                    label: size === 100 ? '标准' : `${size}%`,
                  }))}
                  onChange={(next) => {
                    const zoom = Number(next);
                    void savePatch({ textZoom: zoom }, 'appearance');
                    void applyTextZoom(zoom);
                  }}
                />
              </div>
            }
          />
          <SettingRow
            title="玻璃质感"
            description="顶栏与弹层用半透明模糊，低端机开着会掉帧"
            control={
              <Toggle
                checked={settings.glass ?? false}
                label="玻璃质感"
                onChange={(next) => {
                  void savePatch({ glass: next }, 'appearance');
                }}
              />
            }
            last
          />
        </CardGroup>

        <CardGroup title="动效">
          <SettingRow
            title="动效档位"
            description={MOTION_LEVELS.find((item) => item.id === motionLevel)?.hint ?? ''}
            control={chevron}
            onClick={() => setPicker('motion')}
            last
          />
        </CardGroup>

        <CardGroup title="流畅度">
          <SettingRow
            title="界面渲染"
            description={
              perfMode === 'smooth'
                ? '流畅优先：关掉毛玻璃与位移动画，滚动更省力（老机器建议留这个）'
                : '精致优先：保留毛玻璃与位移动画'
            }
            control={
              <Segmented
                value={perfChoice}
                onChange={(next) => {
                  setPerfChoice(next);
                  setPerfMode(next);
                }}
                options={[
                  { value: 'auto', label: '自动' },
                  { value: 'pretty', label: '精致' },
                  { value: 'smooth', label: '流畅' },
                ]}
              />
            }
          />
          <SettingRow
            title="自动判断依据"
            description={`这台手机判成了「${detectedMode === 'smooth' ? '流畅优先' : '精致优先'}」。自动档看 CPU 核数、内存、系统「减少动效」偏好和几帧的真实耗时。`}
            last
          />
        </CardGroup>

        <CardGroup title="照片与导出">
          <SettingRow
            title="上传时压缩"
            description="超过 4000px 的照片会先缩到可读尺寸，省一半空间"
            control={
              <Toggle
                checked={settings.compressOnUpload ?? true}
                label="上传时压缩"
                onChange={(next) => {
                  void savePatch({ compressOnUpload: next });
                }}
              />
            }
          />
          <SettingRow
            title="保留原图"
            description="关掉后只存压缩版，导出印刷时会不够用"
            control={
              <Toggle
                checked={settings.keepOriginal ?? true}
                label="保留原图"
                onChange={(next) => {
                  void savePatch({ keepOriginal: next });
                }}
              />
            }
          />
          <SettingRow
            title="预览最长边"
            description="界面上看图用的尺寸，越大越清晰也越占内存"
            control={
              <span
                className="m-num text-[13.5px]"
                style={{ color: 'var(--m-ink-2)', display: 'flex', alignItems: 'center', gap: 6 }}
              >
                {settings.previewMaxEdge}px
                <Icon.chevronRight size={16} color="var(--m-ink-3)" />
              </span>
            }
            onClick={() => setPicker('preview')}
          />
          <SettingRow
            title="AI 读图尺寸"
            description="发给模型的图片最长边，越大越准、越贵"
            control={
              <span
                className="m-num text-[13.5px]"
                style={{ color: 'var(--m-ink-2)', display: 'flex', alignItems: 'center', gap: 6 }}
              >
                {settings.aiImageMaxEdge}px
                <Icon.chevronRight size={16} color="var(--m-ink-3)" />
              </span>
            }
            onClick={() => setPicker('aiEdge')}
          />
          <SettingRow
            title="默认相框"
            description={FRAME_PRESETS.find((item) => item.id === defaultFrame)?.note ?? ''}
            control={
              <span
                className="text-[13.5px]"
                style={{ color: 'var(--m-ink-2)', display: 'flex', alignItems: 'center', gap: 6 }}
              >
                {FRAME_PRESETS.find((item) => item.id === defaultFrame)?.label ?? '无相框'}
                <Icon.chevronRight size={16} color="var(--m-ink-3)" />
              </span>
            }
            onClick={() => setPicker('frame')}
            last
          />
        </CardGroup>

        <CardGroup title="关于">
          <SettingRow
            title="版本"
            description="照片故事 · 安卓版 · 内测线"
            control={
              <span className="m-num text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                {APP_VERSION_LABEL}
              </span>
            }
          />
          <SettingRow
            title="检查更新"
            description={
              badge.hasUpdate
                ? `发现 ${badge.latestLabel ?? '新版本'}，点开看看`
                : badge.checkedAt
                  ? `上次检查 ${describeCheckedAt(badge.checkedAt)}`
                  : '看看 Gitee 上有没有新版'
            }
            control={
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {badge.hasUpdate ? <Chip tone="copper">有新版本</Chip> : null}
                <span className="m-num text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                  当前 {APP_VERSION_LABEL}
                </span>
                <Icon.chevronRight size={16} color="var(--m-ink-3)" />
              </span>
            }
            onClick={() => setUpdateOpen(true)}
          />
          <SettingRow
            title="存储与备份"
            description="看空间被什么占了；换手机时一键搬走全部项目与照片"
            control={chevron}
            onClick={() => navigate(ROUTES.storage)}
          />
          <SettingRow
            title="回收站"
            description="删掉的照片先放这里，彻底删除才真的从手机里抹掉"
            control={chevron}
            onClick={() => navigate(ROUTES.trash)}
          />
          <SettingRow
            title="兼容性自检"
            description="看看这台手机的内核、绘图、存储有没有问题，出怪事时先来这里"
            control={chevron}
            onClick={() => navigate(ROUTES.compat)}
          />
          <SettingRow
            title="更新日志"
            description="每一版改了什么"
            control={chevron}
            onClick={() => navigate(ROUTES.changelog)}
          />
          <SettingRow
            title="启动页"
            description={
              settings.startPage === 'keep'
                ? '手机版固定从主页启动，这项只随备份保存'
                : `打开应用先落在「${START_LABEL[settings.startPage ?? 'home']}」`
            }
            control={chevron}
            onClick={() => setPicker('start')}
          />
          <SettingRow
            title="启动时自动检查更新"
            description={badge.auto ? '开机 24 小时内查过一次就不再打扰' : '关掉后只能自己点「检查更新」'}
            control={<AutoCheckToggle />}
          />
          <SettingRow
            title="数据存放"
            description="所有数据只保存在这台手机上，卸载应用才会清除"
            last
          />
        </CardGroup>

        <p className="px-4 text-center text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
          改动会立刻生效。密钥只存本机，不会上传到别处。
        </p>
      </main>

      <PageBottom extra={8} />

      {/* ---------------------------------------------------- 检查更新（Gitee） */}
      <UpdateSheet open={updateOpen} onClose={() => setUpdateOpen(false)} />

      {/* ---------------------------------------------------- 模型与密钥 */}
      <Sheet
        full
        open={sheet === 'model'}
        onClose={() => setSheet(null)}
        title="模型与密钥"
        subtitle="直连服务商接口，密钥只写在这台手机上"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" loading={testing} onClick={() => void handleTest()}>
              测试连接
            </Button>
            <Button block loading={saving} onClick={() => void handleSaveAi()}>
              保存
            </Button>
          </div>
        }
      >
        <div className="grid gap-4 pb-5 pt-1">
          <div>
            <p className="mb-1.5 text-[12.5px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
              服务商
            </p>
            <Segmented
              value={draft.provider}
              options={[
                { value: 'deepseek', label: 'DeepSeek' },
                { value: 'zhipu', label: '智谱' },
                { value: 'custom', label: '自定义' },
              ]}
              onChange={pickProvider}
            />
            <p className="mt-1.5 px-0.5 text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              {draft.provider === 'custom'
                ? '自定义地址用于其他兼容 OpenAI 接口的服务，模型名要自己填'
                : AI_PRESETS[draft.provider].note}
            </p>
          </div>

          <TextField
            label="服务地址"
            value={draft.baseURL}
            onChange={(next) => setDraft((current) => ({ ...current, baseURL: next }))}
            placeholder="https://api.deepseek.com"
            inputMode="url"
          />

          <TextField
            label="模型名"
            value={draft.model}
            onChange={(next) => setDraft((current) => ({ ...current, model: next }))}
            placeholder="deepseek-flash"
          />

          <TextField
            label="API Key"
            type={draft.showKey ? 'text' : 'password'}
            value={draft.apiKey}
            onChange={(next) => setDraft((current) => ({ ...current, apiKey: next }))}
            placeholder={
              ai?.hasKey ? `已配置 ${ai.keyHint ?? ''}，留空则不修改` : 'sk-...'
            }
            suffix={
              <button
                type="button"
                aria-label={draft.showKey ? '隐藏密钥' : '显示密钥'}
                onClick={() => setDraft((current) => ({ ...current, showKey: !current.showKey }))}
                className="m-press flex h-9 w-9 items-center justify-center rounded-full"
                style={{ color: 'var(--m-ink-3)' }}
              >
                {draft.showKey ? <Icon.eyeOff size={18} /> : <Icon.eye size={18} />}
              </button>
            }
          />

          <Slider
            label="温度"
            value={draft.temperature}
            min={0}
            max={1}
            step={0.05}
            onChange={(next) => setDraft((current) => ({ ...current, temperature: next }))}
            format={(value) => value.toFixed(2)}
          />

          <TextField
            label="最大输出 token"
            type="number"
            inputMode="numeric"
            value={String(draft.maxTokens)}
            onChange={(next) =>
              setDraft((current) => ({ ...current, maxTokens: Number(next.replace(/\D/g, '')) }))
            }
            suffix={
              <span className="shrink-0 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                上限 {clampMaxTokens(draft.provider, draft.baseURL, 8192)}
              </span>
            }
          />

          <div>
            <p className="mb-1.5 text-[12.5px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
              推理强度
            </p>
            <Segmented
              value={draft.reasoning}
              options={[
                { value: 'off', label: '关闭' },
                { value: 'low', label: '低' },
                { value: 'high', label: '高' },
              ]}
              onChange={(next) => setDraft((current) => ({ ...current, reasoning: next }))}
            />
            <p className="mt-1.5 text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              关掉最省；批量写文案够用，评分建议用「低」。「高」更准，也更费。
            </p>
          </div>

          <div>
            <p className="mb-1.5 text-[12.5px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
              图片精度
            </p>
            <Segmented
              value={draft.imageDetail}
              options={[
                { value: 'high', label: '原图' },
                { value: 'low', label: '512px' },
              ]}
              onChange={(next) => setDraft((current) => ({ ...current, imageDetail: next }))}
            />
          </div>

          <div
            className="rounded-[var(--m-r-sm)] px-3 py-2.5 text-[12.5px] leading-relaxed"
            style={{
              background: 'var(--m-surface-2)',
              color: testResult ? (testResult.ok ? 'var(--m-good)' : 'var(--m-bad)') : 'var(--m-ink-3)',
            }}
          >
            {testing
              ? '正在请求…'
              : testResult
                ? testResult.text
                : ai?.hasKey
                  ? `已保存的密钥：${ai.keyHint ?? ''}`
                  : '还没有密钥。填好上面的 Key 再点「测试连接」。'}
          </div>
        </div>
      </Sheet>

      {/* ---------------------------------------------------- 生成风格 */}
      <Sheet
        full
        open={sheet === 'style'}
        onClose={() => setSheet(null)}
        title="生成风格"
        subtitle="决定 AI 给你什么样的标题和叙事"
        footer={
          <Button block loading={saving} onClick={() => void handleSaveStyle()}>
            保存
          </Button>
        }
      >
        <div className="grid gap-5 pb-5 pt-1">
          <div>
            <p className="mb-1.5 text-[12.5px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
              标题写法
            </p>
            <div
              className="overflow-hidden"
              style={{ border: '1px solid var(--m-line)', borderRadius: 'var(--m-r-sm)' }}
            >
              {TITLE_STYLES.map((item, index) => {
                const active = draftTitleStyle === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDraftTitleStyle(item.id)}
                    className="m-press flex w-full items-start gap-2 px-3 py-2.5 text-left"
                    style={{
                      background: active ? 'var(--m-copper-soft)' : 'var(--m-surface)',
                      borderBottom:
                        index === TITLE_STYLES.length - 1 ? 'none' : '1px solid var(--m-line)',
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        className="block text-[14px] font-medium"
                        style={{ color: active ? 'var(--m-copper-ink)' : 'var(--m-ink)' }}
                      >
                        {item.label}
                      </span>
                      <span
                        className="mt-0.5 block text-[12px] leading-snug"
                        style={{ color: 'var(--m-ink-3)' }}
                      >
                        {item.note}
                      </span>
                    </span>
                    {active && <Icon.check size={16} color="var(--m-copper)" />}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 px-0.5 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              例：{styleExamples(getTitleStyle(draftTitleStyle)).join(' · ')}
            </p>
          </div>

          <div>
            <p className="mb-1.5 text-[12.5px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
              标题字数
            </p>
            <div className="flex flex-wrap gap-2">
              {TITLE_RANGES.map((item) => (
                <Chip
                  key={item.id}
                  active={hasPresetRange === item.id}
                  onClick={() => setDraftRange({ min: item.min, max: item.max })}
                >
                  {item.label}
                </Chip>
              ))}
              <Chip
                active={hasPresetRange === null}
                onClick={() => {
                  if (hasPresetRange === null) return;
                  setDraftRange((current) => clampTitleRange(current));
                }}
              >
                自定义
              </Chip>
            </div>
            {hasPresetRange === null && (
              <div className="mt-2 flex items-start gap-2">
                <div className="flex-1">
                  <TextField
                    label="最少"
                    type="number"
                    inputMode="numeric"
                    value={String(draftRange.min)}
                    onChange={(next) => {
                      const min = clamp(Number(next.replace(/\D/g, '')) || 1, 1, 24);
                      setDraftRange((current) => clampTitleRange({ min, max: Math.max(min, current.max) }));
                    }}
                  />
                </div>
                <div className="flex-1">
                  <TextField
                    label="最多"
                    type="number"
                    inputMode="numeric"
                    value={String(draftRange.max)}
                    onChange={(next) => {
                      const max = clamp(Number(next.replace(/\D/g, '')) || draftRange.min, draftRange.min, 24);
                      setDraftRange((current) => clampTitleRange({ min: current.min, max }));
                    }}
                  />
                </div>
              </div>
            )}
            <p className="mt-1.5 px-0.5 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              现在：{titleRangeLabelSafe(draftRange)}
            </p>
          </div>

          <div>
            <p className="mb-1.5 text-[12.5px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
              叙事口吻
            </p>
            <div
              className="overflow-hidden"
              style={{ border: '1px solid var(--m-line)', borderRadius: 'var(--m-r-sm)' }}
            >
              {NARRATIVE_STYLES.map((item, index) => {
                const active = draftNarrative === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDraftNarrative(item.id)}
                    className="m-press flex w-full items-center gap-2 px-3 py-2.5 text-left"
                    style={{
                      background: active ? 'var(--m-copper-soft)' : 'var(--m-surface)',
                      borderBottom:
                        index === NARRATIVE_STYLES.length - 1 ? 'none' : '1px solid var(--m-line)',
                    }}
                  >
                    <span
                      className="min-w-0 flex-1 text-[14px]"
                      style={{ color: active ? 'var(--m-copper-ink)' : 'var(--m-ink)' }}
                    >
                      {item.label}
                    </span>
                    {active && <Icon.check size={16} color="var(--m-copper)" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-[12.5px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
              篇幅
            </p>
            <Segmented
              value={draftLength}
              options={STORY_LENGTHS.map((item) => ({
                value: item.id,
                label: item.id === 'short' ? '短' : item.id === 'medium' ? '中' : '长',
              }))}
              onChange={setDraftLength}
            />
            <p className="mt-1.5 px-0.5 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              {getStoryLength(draftLength).label}，每张照片一段
            </p>
          </div>
        </div>
      </Sheet>

      {/* ---------------------------------------------------- 生成参数 */}
      <Sheet
        open={sheet === 'params'}
        onClose={() => setSheet(null)}
        title="并发与超时"
        subtitle="改大了更快，但更容易撞上服务商的限流"
        footer={
          <Button block loading={saving} onClick={() => void handleSaveParams()}>
            保存
          </Button>
        }
      >
        <div className="grid gap-5 pb-4 pt-2">
          <Slider
            label="并发数"
            value={draftConcurrency}
            min={MIN_CONCURRENCY}
            max={MAX_CONCURRENCY}
            onChange={setDraftConcurrency}
            format={(value) => `${value} 张`}
          />
          <Slider
            label="单张超时"
            value={draftTimeout}
            min={Math.round(MIN_TIMEOUT_MS / 1000)}
            max={Math.round(MAX_TIMEOUT_MS / 1000)}
            step={10}
            onChange={setDraftTimeout}
            format={(value) => `${value} 秒`}
          />
          <Slider
            label="失败重试"
            value={draftRetries}
            min={0}
            max={MAX_RETRIES}
            onChange={setDraftRetries}
            format={(value) => (value === 0 ? '不重试' : `${value} 次`)}
          />
          <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
            免费模型通常只容忍一两个请求同时跑；超时按单张算，网络差时给足 90 秒以上。
          </p>
        </div>
      </Sheet>

      {/* ---------------------------------------------------- 下拉选择 */}
      <SelectSheet<MotionLevel>
        open={picker === 'motion'}
        title="动效档位"
        value={motionLevel}
        options={MOTION_LEVELS.map((item) => ({
          value: item.id,
          label: item.label,
          hint: item.hint,
        }))}
        onSelect={(next) => {
          void savePatch(
            {
              motion: { ...(settings.motion ?? DEFAULT_MOTION), level: next },
              animations: next !== 'off',
            },
            'motion',
          );
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<FrameStyle>
        open={picker === 'frame'}
        title="默认相框"
        value={defaultFrame}
        options={FRAME_PRESETS.map((item) => ({
          value: item.id,
          label: item.label,
          hint: item.note,
        }))}
        onSelect={(next) => {
          void savePatch({ defaultFrame: next });
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<string>
        open={picker === 'preview'}
        title="预览最长边"
        value={String(settings.previewMaxEdge)}
        options={PREVIEW_EDGES.map((edge) => ({
          value: String(edge),
          label: `${edge}px`,
          hint: edge <= 640 ? '省内存，缩略图够用' : '更清晰，占内存更多',
        }))}
        onSelect={(next) => {
          void savePatch({ previewMaxEdge: Number(next) });
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<string>
        open={picker === 'aiEdge'}
        title="AI 读图尺寸"
        value={String(settings.aiImageMaxEdge)}
        options={AI_EDGES.map((edge) => ({
          value: String(edge),
          label: `${edge}px`,
          hint: edge <= 1024 ? '默认，清晰度和花费平衡' : '细节更多，单张更贵',
        }))}
        onSelect={(next) => {
          void savePatch({ aiImageMaxEdge: Number(next) });
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<'home' | 'projects' | 'keep'>
        open={picker === 'start'}
        title="启动页"
        value={settings.startPage ?? 'home'}
        options={[
          { value: 'home', label: '主页', hint: '每天打开先看到上次的项目' },
          { value: 'projects', label: '项目', hint: '直接进项目列表' },
          { value: 'keep', label: '上次退出时的页面', hint: '手机版暂时固定回到主页' },
        ]}
        onSelect={(next) => {
          void savePatch({ startPage: next });
        }}
        onClose={() => setPicker(null)}
      />
    </>
  );
}

/** 标题字数的一句话说明（界面上多处复用） */
function titleRangeLabelSafe(range: TitleRange): string {
  const safe = clampTitleRange(range);
  return safe.min === safe.max ? `${safe.min} 字` : `${safe.min}–${safe.max} 字`;
}
