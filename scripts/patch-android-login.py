from pathlib import Path

manifest = Path('android/app/src/main/AndroidManifest.xml')
text = manifest.read_text()
snippet = '''<intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="com.aurumgold.desk" android:host="ninjatrader" />
            </intent-filter>'''
if 'android:host="ninjatrader"' not in text:
    text = text.replace('</activity>', snippet + '\n        </activity>', 1)
if 'REQUEST_INSTALL_PACKAGES' not in text:
    text = text.replace(
        '<application',
        '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application',
        1,
    )
provider = '''<provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="com.aurumgold.desk.updater"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/desk_update_paths" />
        </provider>'''
if 'com.aurumgold.desk.updater' not in text:
    text = text.replace('</application>', provider + '\n    </application>', 1)
manifest.write_text(text)

gradle = Path('android/app/build.gradle')
gradle_text = gradle.read_text()
if 'okhttp3' not in gradle_text:
    gradle_text = gradle_text.replace('dependencies {', "dependencies {\n    implementation 'com.squareup.okhttp3:okhttp:4.12.0'", 1)
    gradle.write_text(gradle_text)

paths = Path('android/app/src/main/res/xml')
paths.mkdir(parents=True, exist_ok=True)
(paths / 'desk_update_paths.xml').write_text('<paths><cache-path name="updates" path="." /></paths>\n')

activities = list(Path('android').rglob('MainActivity.java'))
if len(activities) != 1:
    raise SystemExit('Expected one MainActivity.java so the phone can catch the NinjaTrader return.')
activity = activities[0]
source = activity.read_text()
activity.parent.joinpath('DeskUpdatePlugin.java').write_text(Path('scripts/DeskUpdatePlugin.java').read_text())
activity.parent.joinpath('DeskSocketPlugin.java').write_text(Path('scripts/DeskSocketPlugin.java').read_text())
server = activity.parent / 'LoopbackAuthServer.java'
server.write_text(Path('scripts/LoopbackAuthServer.java').read_text())
if 'LoopbackAuthServer.start()' not in source:
    if 'class MainActivity extends BridgeActivity {}' in source:
        source = source.replace(
            'class MainActivity extends BridgeActivity {}',
            'class MainActivity extends BridgeActivity {\n    @Override\n    public void onCreate(android.os.Bundle savedInstanceState) {\n        registerPlugin(DeskUpdatePlugin.class);\n        registerPlugin(DeskSocketPlugin.class);\n        super.onCreate(savedInstanceState);\n        LoopbackAuthServer.start();\n    }\n}',
        )
    elif 'super.onCreate(savedInstanceState);' in source:
        source = source.replace('super.onCreate(savedInstanceState);', 'super.onCreate(savedInstanceState);\n        LoopbackAuthServer.start();', 1)
    else:
        raise SystemExit('MainActivity has no onCreate to start the sign-in listener.')
    activity.write_text(source)
