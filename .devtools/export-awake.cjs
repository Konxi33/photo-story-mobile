const fs = require('fs');
const p = 'src/mobile/components/export-dialog.tsx';
let s = fs.readFileSync(p, 'utf8');
const a = `    setAudit(null);
    setAuditReport(null);
    setAuditError(null);

    const output: RunRow[] = [];`;
const b = `    setAudit(null);
    setAuditReport(null);
    setAuditError(null);

    // 导出可能跑一两分钟，中途自动锁屏会把活掐掉（小米/OPPO 尤其爱在息屏后冻结）。
    // 这里只在真的开始导出时点亮常亮，结束后无条件还原。
    void setKeepAwake(true);

    const output: RunRow[] = [];`;
if (!s.includes(a)) throw new Error('anchor1');
s = s.split(a).join(b);
const c = `    } finally {
      busyRef.current = false;
      setBusy(false);
      setRunStep(null);
      setProgress(null);
      setElapsedMs(Date.now() - startedAtRef.current);
    }`;
const d = `    } finally {
      busyRef.current = false;
      void setKeepAwake(false);
      setBusy(false);
      setRunStep(null);
      setProgress(null);
      setElapsedMs(Date.now() - startedAtRef.current);
    }`;
if (!s.includes(c)) throw new Error('anchor2');
s = s.split(c).join(d);
// 加 import
const firstImport = "import { es } from '@/core/lib/i18n';";
fs.writeFileSync(p, s, 'utf8');
console.log('ok');
