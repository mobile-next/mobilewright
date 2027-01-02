set -e; cd "$(dirname "$0")"; SDK=~/Library/Android/sdk; BT=$SDK/build-tools/36.0.0; J=$SDK/platforms/android-35/android.jar
export JAVA_HOME=$(/usr/libexec/java_home); rm -rf out; mkdir -p out/c
javac -nowarn --release 8 -cp $J -d out/c src/dev/mobilewright/races/*.java 2>&1 | grep -v warning || true
$BT/d8 --min-api 28 --lib $J --output out $(find out/c -name '*.class')
$BT/aapt2 link -I $J --manifest AndroidManifest.xml -o out/u.apk; (cd out && zip -q u.apk classes.dex)
[ -f k.jks ] || keytool -genkeypair -keystore k.jks -storepass android -keypass android -alias a -keyalg RSA -dname CN=test -validity 9999 2>/dev/null
$BT/zipalign -f 4 out/u.apk out/app.apk; $BT/apksigner sign --ks k.jks --ks-pass pass:android out/app.apk; ls -l out/app.apk
