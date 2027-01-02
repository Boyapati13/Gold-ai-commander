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
