const fs = require('fs');
const p = 'android/app/src/main/AndroidManifest.xml';
let s = fs.readFileSync(p, 'utf8');

// 1) shortcut meta-data 挂在 activity 里
if (!s.includes('android.app.shortcuts')) {
  s = s.replace(
`            <intent-filter>
                <action android:name="android.intent.action.MAIN" />`,
`            <meta-data
                android:name="android.app.shortcuts"
                android:resource="@xml/shortcuts" />

            <intent-filter>
                <action android:name="android.intent.action.MAIN" />`);
}

// 2) photostory:// 深链
if (!s.includes('android:scheme="photostory"')) {
  s = s.replace(
`        </activity>`,
`            <!-- 桌面快捷方式与将来的深链都走 photostory:// -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="photostory" />
            </intent-filter>
        </activity>`);
}
fs.writeFileSync(p, s, 'utf8');
console.log('manifest ok');
