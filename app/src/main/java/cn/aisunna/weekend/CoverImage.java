package cn.aisunna.weekend;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.media.ExifInterface;
import android.util.Base64;
import com.caverock.androidsvg.SVG;
import com.caverock.androidsvg.SVGParseException;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;

/** Creates bounded, upright images without retaining the original or its metadata. */
final class CoverImage {
    private static final int MAX_SOURCE = 16 * 1024 * 1024;
    enum Target {
        MANUSCRIPT(360,510,128*1024), AVATAR(256,256,64*1024), EPUB(480,680,0);
        final int width,height,maxBytes;
        Target(int width,int height,int maxBytes) {
            this.width=width; this.height=height; this.maxBytes=maxBytes;
        }
    }

    static String read(InputStream input, File cache, Target target) throws IOException {
        File photo = File.createTempFile("picked-photo-", ".tmp", cache);
        try {
            try (FileOutputStream out = new FileOutputStream(photo)) {
                byte[] buffer = new byte[32768];
                int total = 0;
                for (int n; (n = input.read(buffer)) != -1;) {
                    total += n;
                    if (total > MAX_SOURCE) throw new IOException("请选择 16 MB 以内的图片。");
                    out.write(buffer, 0, n);
                }
            }
            byte[] jpeg = thumbnail(() -> new FileInputStream(photo),target);
            return "data:image/jpeg;base64," + Base64.encodeToString(jpeg, Base64.NO_WRAP);
        } finally {
            photo.delete();
        }
    }

    static void writeEpubCover(byte[] image, boolean svg, File output) throws IOException {
        try (FileOutputStream out = new FileOutputStream(output)) {
            if (svg) renderVector(image, out);
            else out.write(thumbnail(() -> new ByteArrayInputStream(image),Target.EPUB));
        } catch (RuntimeException invalid) {
            throw new IOException("封面图像无法解码。", invalid);
        }
    }

    static byte[] decodeIllustration(String data) throws IOException {
        String prefix = "data:image/jpeg;base64,";
        int limit = Target.MANUSCRIPT.maxBytes;
        if (!data.startsWith(prefix) || data.length() > prefix.length() + 4 * ((limit + 2) / 3))
            throw new IOException("人物图数据无效。");
        byte[] bytes;
        try {
            bytes = java.util.Base64.getDecoder().decode(data.substring(prefix.length()));
        } catch (IllegalArgumentException invalid) {
            throw new IOException("人物图数据无效。", invalid);
        }
        if (bytes.length < 4 || bytes.length > limit || bytes[0] != (byte)0xff || bytes[1] != (byte)0xd8
                || bytes[2] != (byte)0xff || bytes[bytes.length - 2] != (byte)0xff || bytes[bytes.length - 1] != (byte)0xd9)
            throw new IOException("人物图数据不完整。");
        return bytes;
    }

    private static void renderVector(byte[] image, FileOutputStream out) throws IOException {
        // The importer has already checked this standalone static drawing. No external resolver is registered.
        SVG.setInternalEntitiesEnabled(false);
        SVG drawing;
        try { drawing = SVG.getFromInputStream(new ByteArrayInputStream(image)); }
        catch (SVGParseException invalid) { throw new IOException("无法解析矢量封面。", invalid); }
        RectF viewBox = drawing.getDocumentViewBox();
        float ratio = drawing.getDocumentAspectRatio();
        float w = drawing.getDocumentWidth(), h = drawing.getDocumentHeight();
        if (!(w > 0)) w = h > 0 && ratio > 0 ? h * ratio : viewBox == null ? 300 : viewBox.width();
        if (!(h > 0)) h = ratio > 0 ? w / ratio : viewBox == null ? 150 : viewBox.height();
        if (!(w > 0 && h > 0 && w <= 100000 && h <= 100000)) throw new IOException("矢量封面尺寸无效。");
        float scale = Math.min(480f / w, 680f / h);
        Bitmap cover = Bitmap.createBitmap(Math.max(1, Math.round(scale*w)),
                Math.max(1, Math.round(scale*h)), Bitmap.Config.ARGB_8888);
        try {
            Canvas canvas = new Canvas(cover);
            canvas.drawColor(Color.WHITE);
            canvas.scale(cover.getWidth() / w, cover.getHeight() / h);
            drawing.renderToCanvas(canvas, new RectF(0, 0, w, h));
            if (!cover.compress(Bitmap.CompressFormat.JPEG, 85, out)) throw new IOException("无法保存矢量封面。");
        } finally { cover.recycle(); }
    }

    private interface ImageSource { InputStream open() throws IOException; }

    private static byte[] thumbnail(ImageSource image,Target target) throws IOException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        try (InputStream in = image.open()) { BitmapFactory.decodeStream(in, null, options); }
        if (options.outWidth <= 0 || options.outHeight <= 0)
            throw new IOException("图片无法读取，请选择 JPG、PNG 或 WebP 图片。");
        if (Math.max(options.outWidth, options.outHeight) > 32768)
            throw new IOException("图片尺寸过大，请缩小后再选择。");
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 1536)
            options.inSampleSize *= 2;
        options.inJustDecodeBounds = false;
        Bitmap source;
        try (InputStream in = image.open()) { source = BitmapFactory.decodeStream(in, null, options); }
        if (source == null) throw new IOException("无法读取图片内容。");
        try {
            int orientation = ExifInterface.ORIENTATION_NORMAL;
            try (InputStream in = image.open()) {
                orientation = new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION, orientation);
            } catch (IOException ignored) { /* Some decodable images have no EXIF metadata. */ }
            boolean swapped = orientation >= 5 && orientation <= 8;
            int sourceWidth = swapped ? source.getHeight() : source.getWidth();
            int sourceHeight = swapped ? source.getWidth() : source.getHeight();
            boolean crop = target != Target.EPUB;
            float scaleX = (float) target.width / sourceWidth, scaleY = (float) target.height / sourceHeight;
            float scale = crop ? Math.max(scaleX,scaleY) : Math.min(1f,Math.min(scaleX,scaleY));
            int width = crop ? target.width : Math.max(1, Math.round(sourceWidth * scale));
            int height = crop ? target.height : Math.max(1, Math.round(sourceHeight * scale));
            Matrix matrix = new Matrix();
            matrix.setTranslate(-source.getWidth()/2f, -source.getHeight()/2f);
            switch (orientation) {
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL: matrix.postScale(-1, 1); break;
                case ExifInterface.ORIENTATION_ROTATE_180: matrix.postRotate(180); break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL: matrix.postScale(1, -1); break;
                case ExifInterface.ORIENTATION_TRANSPOSE: matrix.postRotate(90); matrix.postScale(-1, 1); break;
                case ExifInterface.ORIENTATION_ROTATE_90: matrix.postRotate(90); break;
                case ExifInterface.ORIENTATION_TRANSVERSE: matrix.postRotate(90); matrix.postScale(1, -1); break;
                case ExifInterface.ORIENTATION_ROTATE_270: matrix.postRotate(270); break;
            }
            matrix.postScale(scale, scale);
            matrix.postTranslate(width/2f, height/2f);
            Bitmap cover = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            try {
                Canvas canvas = new Canvas(cover);
                canvas.drawColor(Color.WHITE);
                canvas.drawBitmap(source, matrix, new Paint(Paint.FILTER_BITMAP_FLAG));
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                if (!cover.compress(Bitmap.CompressFormat.JPEG, crop ? 78 : 85, out)
                        || (crop && out.size() > target.maxBytes))
                    throw new IOException("图片处理失败，请尝试其他图片。");
                return out.toByteArray();
            } finally { cover.recycle(); }
        } finally { source.recycle(); }
    }
}
