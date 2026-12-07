package cn.aisunna.weekend;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.media.ExifInterface;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;

/** Creates a small, upright book cover without retaining the original photo or its metadata. */
final class CoverImage {
    private static final int WIDTH = 360, HEIGHT = 510;
    private static final int MAX_SOURCE = 16 * 1024 * 1024;
    private static final int MAX_JPEG = 128 * 1024;

    static String read(InputStream input, File cache) throws IOException {
        File photo = File.createTempFile("manuscript-cover-", ".tmp", cache);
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
            return thumbnail(photo.getPath());
        } finally {
            photo.delete();
        }
    }

    private static String thumbnail(String path) throws IOException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(path, options);
        if (options.outWidth <= 0 || options.outHeight <= 0)
            throw new IOException("图片无法读取，请选择 JPG、PNG 或 WebP 图片。");
        if (Math.max(options.outWidth, options.outHeight) > 32768)
            throw new IOException("图片尺寸过大，请缩小后再选择。");
        options.inSampleSize = 1;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 1536)
            options.inSampleSize *= 2;
        options.inJustDecodeBounds = false;
        Bitmap source = BitmapFactory.decodeFile(path, options);
        if (source == null) throw new IOException("无法读取图片内容。");
        try {
            int orientation = ExifInterface.ORIENTATION_NORMAL;
            try {
                orientation = new ExifInterface(path).getAttributeInt(ExifInterface.TAG_ORIENTATION, orientation);
            } catch (IOException ignored) { /* Some decodable images have no EXIF metadata. */ }
            boolean swapped = orientation >= 5 && orientation <= 8;
            float scale = Math.max(WIDTH / (float)(swapped ? source.getHeight() : source.getWidth()),
                                   HEIGHT / (float)(swapped ? source.getWidth() : source.getHeight()));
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
            matrix.postTranslate(WIDTH/2f, HEIGHT/2f);
            Bitmap cover = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888);
            try {
                Canvas canvas = new Canvas(cover);
                canvas.drawColor(Color.WHITE);
                canvas.drawBitmap(source, matrix, new Paint(Paint.FILTER_BITMAP_FLAG));
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                if (!cover.compress(Bitmap.CompressFormat.JPEG, 78, out) || out.size() > MAX_JPEG)
                    throw new IOException("封面处理失败，请尝试其他图片。");
                return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            } finally { cover.recycle(); }
        } finally { source.recycle(); }
    }
}
