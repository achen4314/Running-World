import {cpSync,readFileSync,writeFileSync,existsSync,mkdirSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import sharp from 'sharp';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
rmSync('www',{force:true,recursive:true});mkdirSync('www');
for(const name of ['index.html','css','js','favicon.svg','sw.js','manifest.webmanifest','icon-192.png','icon-512.png','vendor'])cpSync('../'+name,'www/'+name,{recursive:true});
const platform=process.argv[2];
const version=JSON.parse(readFileSync('../package.json','utf8')).version;
const [major,minor,patchNumber]=version.split('.').map(Number);
const buildCode=major*10000+minor*100+patchNumber;
if(!['android','ios'].includes(platform))throw Error('Specify android or ios');
function cap(...args){execFileSync(process.execPath,['node_modules/@capacitor/cli/bin/capacitor',...args],{stdio:'inherit'});}
if(platform==='ios'&&!existsSync('ios')){
  mkdirSync('ios');
  execFileSync('tar',['-xzf','node_modules/@capacitor/cli/assets/ios-spm-template.tar.gz','-C','ios']);
  const config=JSON.parse(readFileSync('capacitor.config.json','utf8'));
  for(const [path,key,replacement] of [['ios/App/App.xcodeproj/project.pbxproj','com.getcapacitor.App',config.appId],['ios/App/App/Info.plist','My App',config.appName]]){
    writeFileSync(path,readFileSync(path,'utf8').replaceAll(key,replacement));
  }
}else if(!existsSync(platform))cap('add',platform);
function patch(file,tag,addition,key){
 const s=readFileSync(file,'utf8');
 if(!s.includes(key))writeFileSync(file,s.replace(tag,addition+tag));
}
const icon=size=>sharp('../favicon.svg',{density:1200}).resize(size).flatten({background:'#14171c'}).png();
if(platform==='ios'){
 const project='ios/App/App.xcodeproj/project.pbxproj';
 writeFileSync(project,readFileSync(project,'utf8').replace(/MARKETING_VERSION = [\d.]+;/g,'MARKETING_VERSION = '+version+';').replace(/CURRENT_PROJECT_VERSION = \d+;/g,'CURRENT_PROJECT_VERSION = '+buildCode+';'));
 patch('ios/App/App/Info.plist','</dict>','<key>NSCameraUsageDescription</key><string>拍摄跑姿或动作视频，在设备上分析姿态。</string>\n','NSCameraUsageDescription');
 await icon(1024).toFile('ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png');
}else{
 const gradle='android/app/build.gradle';
 writeFileSync(gradle,readFileSync(gradle,'utf8').replace(/versionCode \d+/,'versionCode '+buildCode).replace(/versionName "[\d.]+"/,'versionName "'+version+'"'));
 const dir='android/app/src/main';
 patch(dir+'/AndroidManifest.xml','</manifest>','<uses-permission android:name="android.permission.CAMERA" />\n<uses-feature android:name="android.hardware.camera" android:required="false"/>\n','android.permission.CAMERA');
 for(const [density,size] of Object.entries({mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192})){
  const dest=dir+'/res/mipmap-'+density+'/';
  for(const name of ['ic_launcher','ic_launcher_round'])await icon(size).toFile(dest+name+'.png');
  const inset=Math.round(size*.625);
  await icon(size).extend({top:inset,bottom:inset,left:inset,right:inset,background:'#14171c'}).toFile(dest+'ic_launcher_foreground.png');
 }
}
cap(platform==='ios'?'copy':'sync',platform);
