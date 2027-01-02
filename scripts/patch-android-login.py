from pathlib import Path

manifest = Path('android/app/src/main/AndroidManifest.xml')
text = manifest.read_text()
snippet = '''<intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="com.aurumgold.desk" android:host="ninjatrader" />
            </intent-filter>'''
if 'com.aurumgold.desk' not in text:
    text = text.replace('</activity>', snippet + '\n        </activity>', 1)
    manifest.write_text(text)

activities = list(Path('android').rglob('MainActivity.java'))
if len(activities) != 1:
    raise SystemExit('Expected one MainActivity.java so the phone can catch the NinjaTrader return.')
activity = activities[0]
source = activity.read_text()
server = activity.parent / 'LoopbackAuthServer.java'
server.write_text(Path('scripts/LoopbackAuthServer.java').read_text())
if 'LoopbackAuthServer.start()' not in source:
    if 'class MainActivity extends BridgeActivity {}' in source:
        source = source.replace(
            'class MainActivity extends BridgeActivity {}',
            'class MainActivity extends BridgeActivity {\n    @Override\n    public void onCreate(android.os.Bundle savedInstanceState) {\n        super.onCreate(savedInstanceState);\n        LoopbackAuthServer.start();\n    }\n}',
        )
    elif 'super.onCreate(savedInstanceState);' in source:
        source = source.replace('super.onCreate(savedInstanceState);', 'super.onCreate(savedInstanceState);\n        LoopbackAuthServer.start();', 1)
    else:
        raise SystemExit('MainActivity has no onCreate to start the sign-in listener.')
    activity.write_text(source)
