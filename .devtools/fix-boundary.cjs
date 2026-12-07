const fs = require('fs');
const p = 'src/mobile/shell/error-boundary.tsx';
let s = fs.readFileSync(p, 'utf8');

s = s.replace(
"import { APP_VERSION_LABEL } from '@/core/config/app';\nimport { Icon } from '@/mobile/ui/icons';",
"import { APP_VERSION_LABEL } from '@/core/config/app';\nimport { Button } from '@/mobile/ui';\nimport { Icon } from '@/mobile/ui/icons';");

s = s.replace(
`interface State {
  error: { message: string; stack?: string } | null;
}`,
`interface State {
  error: { message: string; stack?: string } | null;
  copied: 'idle' | 'ok' | 'fail';
}`);

s = s.replace(
`  state: State = { error: null };`,
`  state: State = { error: null, copied: 'idle' };`);

s = s.replace(
`  private copyDetail = (): void => {`,
`  private copyDetail = (): void => {`);

s = s.replace(
`    const done = () => window.dispatchEvent(new CustomEvent('ps:toast', { detail: { text: '已复制，可以发给开发者' } }));
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(detail).then(done, () => this.legacyCopy(detail, done));
      return;
    }
    this.legacyCopy(detail, done);`,
`    const done = () => this.setState({ copied: 'ok' });
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(detail).then(done, () => this.legacyCopy(detail));
      return;
    }
    this.legacyCopy(detail);`);

s = s.replace(
`  private legacyCopy(text: string, done: () => void): void {
    try {`,
`  private legacyCopy(text: string): void {
    try {`);

s = s.replace(
`      document.body.removeChild(area);
      done();
    } catch {
      window.dispatchEvent(
        new CustomEvent('ps:toast', { detail: { text: '复制失败，请截图发给我', tone: 'bad' } }),
      );
    }
  }`,
`      document.body.removeChild(area);
      this.setState({ copied: 'ok' });
    } catch {
      this.setState({ copied: 'fail' });
    }
  }`);

// 用 Button 组件替换手写 m-btn
s = s.replace(
`          <div className="mt-4 grid gap-2">
            <button
              type="button"
              className="m-btn m-btn-primary"
              onClick={() => {
                if (window.history.length > 1) window.history.back();
                else window.location.hash = '#/home';
              }}
            >
              返回上一页
            </button>
            <button
              type="button"
              className="m-btn"
              onClick={() => {
                window.location.hash = '#/home';
                this.setState({ error: null });
              }}
            >
              回到主页
            </button>
            <button type="button" className="m-btn m-btn-ghost" onClick={this.copyDetail}>
              复制错误信息
            </button>
          </div>`,
`          <div className="mt-4 grid gap-2">
            <Button
              variant="primary"
              block
              onClick={() => {
                if (window.history.length > 1) window.history.back();
                else window.location.hash = '#/home';
              }}
            >
              返回上一页
            </Button>
            <Button
              block
              onClick={() => {
                window.location.hash = '#/home';
                this.setState({ error: null, copied: 'idle' });
              }}
            >
              回到主页
            </Button>
            <Button variant="ghost" block onClick={this.copyDetail}>
              {this.state.copied === 'ok'
                ? '已复制，可以发给开发者'
                : this.state.copied === 'fail'
                  ? '复制失败，请截图'
                  : '复制错误信息'}
            </Button>
          </div>`);

fs.writeFileSync(p, s, 'utf8');
console.log('ok');
