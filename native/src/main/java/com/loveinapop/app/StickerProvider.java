package com.loveinapop.app;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.Base64;
import org.json.JSONObject;
import java.io.*;
import java.util.List;
import java.util.function.Consumer;

// Only explicitly exported packs are exposed. Drafts and the saved sticker
// library stay outside this provider. WhatsApp reads committed packs lazily.
public final class StickerProvider extends ContentProvider {
    private static final String AUTH = BuildConfig.APPLICATION_ID + ".stickers";
    private static final String ENABLE = "com.whatsapp.intent.action.ENABLE_STICKER_PACK";
    private static final String[] FIELDS = {"sticker_pack_identifier","sticker_pack_name",
        "sticker_pack_publisher","sticker_pack_icon","android_play_store_link","ios_app_download_link",
        "sticker_pack_publisher_email","sticker_pack_publisher_website","sticker_pack_privacy_policy_website",
        "sticker_pack_license_agreement_website","image_data_version","whatsapp_will_not_cache_stickers","animated_sticker_pack"};
    private static boolean id(String s) { return s!=null && s.matches("[a-f0-9]{32}"); }
    private static File root(Context c) { return new File(c.getFilesDir(),"whatsapp"); }
    private static File sticker(File dir,int i) { return new File(dir,i+".webp"); }
    private static void clean(File dir) {
        File[] list=dir.listFiles();
        if (list!=null) for (File file:list) file.delete();
        dir.delete();
    }
    private static boolean animated(byte[] data) {
        return data.length>21 && data[12]=='V' && data[13]=='P' && data[14]=='8' &&
            data[15]=='X' && (data[20]&2)!=0;
    }
    private static void add(File dir,JSONObject item) throws Exception {
        int n=item.getInt("index");
        if (n<0 || n>=30 || sticker(dir,n).exists() || n>0 && !sticker(dir,n-1).isFile()) throw new IOException();
        byte[] bytes=Base64.decode(item.getString("data"),Base64.URL_SAFE|Base64.NO_WRAP|Base64.NO_PADDING);
        boolean moving=item.getBoolean("animated");
        if (bytes.length>(moving?500000:100000) || animated(bytes)!=moving) throw new IOException();
        BitmapFactory.Options opts=new BitmapFactory.Options();
        opts.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(bytes,0,bytes.length,opts);
        if (!"image/webp".equals(opts.outMimeType) || opts.outWidth!=512 || opts.outHeight!=512) throw new IOException();
        if (n==0) {
            if (!dir.mkdirs()) throw new IOException();
            Bitmap bitmap=BitmapFactory.decodeByteArray(bytes,0,bytes.length);
            if (bitmap==null) throw new IOException();
            try (FileOutputStream stream=new FileOutputStream(new File(dir,"tray.png"))) {
                Bitmap.createScaledBitmap(bitmap,96,96,true).compress(Bitmap.CompressFormat.PNG,100,stream);
            }
            try (DataOutputStream stream=new DataOutputStream(new FileOutputStream(new File(dir,"kind")))) {
                stream.writeBoolean(moving);
            }
        } else if (moving!=kind(dir)) throw new IOException();
        try (FileOutputStream stream=new FileOutputStream(sticker(dir,n))) { stream.write(bytes); }
    }
    private static boolean kind(File dir) throws IOException {
        try (DataInputStream stream=new DataInputStream(new FileInputStream(new File(dir,"kind")))) {
            return stream.readBoolean();
        }
    }
    private static void answer(Consumer<String> callback,int seq,boolean ok) {
        callback.accept("{\"seq\":"+seq+",\"ok\":"+ok+"}");
    }
    static void handle(Activity app,JSONObject input,Consumer<String> callback) {
        int seq=input.optInt("seq");
        String key=input.optString("key");
        File parent=root(app);
        File temp=new File(parent,"pending-"+key);
        try {
            if (!id(key)) throw new IOException();
            if ("pack-item".equals(input.getString("op"))) {
                if (input.getInt("index")==0) {
                    File[] pending=parent.listFiles(f->f.getName().startsWith("pending-"));
                    if (pending!=null) for(File f:pending) clean(f);
                }
                add(temp,input);
                app.runOnUiThread(()->answer(callback,seq,true));
                return;
            }
            int n=input.getInt("count");
            String name=input.getString("name").trim();
            if (n<3 || n>30 || name.isEmpty() || name.length()>48 || !sticker(temp,n-1).isFile() ||
                    sticker(temp,n).exists() || kind(temp)!=input.getBoolean("animated")) throw new IOException();
            try (DataOutputStream out=new DataOutputStream(new FileOutputStream(new File(temp,"pack")))) {
                out.writeUTF(name);
                out.writeInt(n);
            }
            File pack=new File(parent,key);
            if (!temp.renameTo(pack)) throw new IOException();
            app.runOnUiThread(()->{
                Intent request=new Intent(ENABLE).putExtra("sticker_pack_id",key)
                    .putExtra("sticker_pack_authority",AUTH).putExtra("sticker_pack_name",name);
                for (String pkg:new String[]{"com.whatsapp","com.whatsapp.w4b"}) {
                    try {
                        app.startActivityForResult(request.setPackage(pkg),81);
                        answer(callback,seq,true);
                        return;
                    } catch (ActivityNotFoundException | SecurityException ignored) {}
                }
                clean(pack);
                answer(callback,seq,false);
            });
        } catch (Exception error) {
            if (id(key)) clean(temp);
            app.runOnUiThread(()->answer(callback,seq,false));
        }
    }
    @Override public boolean onCreate() { return true; }
    private static void row(MatrixCursor c, File dir, boolean list) {
        if(!id(dir.getName())) return;
        try (DataInputStream in=new DataInputStream(new FileInputStream(new File(dir,"pack")))) {
            String name=in.readUTF();
            int count=in.readInt();
            if (list) {
                for(int i=0;i<count;i++) c.addRow(new Object[]{i+".webp","💗","Love in a Pop sticker",null});
            } else c.addRow(new Object[]{dir.getName(),name,"Love in a Pop","tray.png","","","","","","","1",0,kind(dir)?1:0});
        } catch (IOException ignored) {}
    }
    private void check() {
        String caller=getCallingPackage();
        if (!"com.whatsapp".equals(caller) && !"com.whatsapp.w4b".equals(caller) &&
            !BuildConfig.APPLICATION_ID.equals(caller)) throw new SecurityException();
    }
    @Override public Cursor query(Uri uri,String[] cols,String where,String[] args,String order) {
        check();
        List<String> p=uri.getPathSegments();
        boolean list=p.size()==2 && "stickers".equals(p.get(0));
        if (p.isEmpty() || p.size()>2 || !list && !"metadata".equals(p.get(0))) return null;
        MatrixCursor c=new MatrixCursor(list ? new String[]{"sticker_file_name","sticker_emoji","sticker_accessibility_text","sticker_sound_file_name"} : FIELDS);
        File dir=root(getContext());
        if (p.size()==1) {
            File[] files=dir.listFiles();
            if (files!=null) for(File f:files) row(c,f,false);
        } else if(id(p.get(1))) row(c,new File(dir,p.get(1)),list);
        return c;
    }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        check();
        List<String> p=uri.getPathSegments();
        if (!"r".equals(mode) || p.size()!=3 || !"stickers_asset".equals(p.get(0)) || !id(p.get(1)) ||
            !p.get(2).matches("tray\\.png|[0-9]{1,2}\\.webp")) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(new File(new File(root(getContext()),p.get(1)),p.get(2)),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public String getType(Uri uri) {
        List<String> p=uri.getPathSegments();
        if (p.size()==3 && "stickers_asset".equals(p.get(0))) return "tray.png".equals(p.get(2))?"image/png":"image/webp";
        if (p.isEmpty()) return null;
        return "vnd.android.cursor."+(p.size()==2 && "metadata".equals(p.get(0))?"item":"dir")+"/vnd."+AUTH+"."+p.get(0);
    }
    @Override public Uri insert(Uri uri,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues v,String s,String[] args){throw new UnsupportedOperationException();}
    @Override public int delete(Uri uri,String s,String[] args){throw new UnsupportedOperationException();}
}
