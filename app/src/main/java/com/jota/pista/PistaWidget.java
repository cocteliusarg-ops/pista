package com.jota.pista;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.widget.RemoteViews;

/** Widget de la pantalla de inicio: la canción que suena, con anterior, pausa y siguiente. */
public class PistaWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        Reproductor r = Reproductor.vivo;
        if (r != null) { r.refrescarWidget(); return; }
        RemoteViews v = vista(ctx, null, null, false, null);
        for (int id : ids) mgr.updateAppWidget(id, v);
    }

    static void refrescar(Context ctx, String titulo, String artista, boolean sonando, Bitmap portada) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, PistaWidget.class));
            if (ids == null || ids.length == 0) return;
            RemoteViews v = vista(ctx, titulo, artista, sonando, portada);
            for (int id : ids) mgr.updateAppWidget(id, v);
        } catch (Exception ignored) {}
    }

    private static RemoteViews vista(Context ctx, String titulo, String artista, boolean sonando, Bitmap portada) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget);
        boolean activo = titulo != null && Reproductor.vivo != null;
        v.setTextViewText(R.id.w_titulo, activo ? titulo : "Project Sound");
        v.setTextViewText(R.id.w_artista, activo ? (artista == null || artista.isEmpty() ? "Tu música" : artista) : "Toca para seguir escuchando");
        if (portada != null) v.setImageViewBitmap(R.id.w_arte, portada);
        else v.setImageViewResource(R.id.w_arte, R.drawable.w_disco);
        v.setImageViewResource(R.id.w_alt, sonando ? R.drawable.w_pausa : R.drawable.w_play);

        Intent abrir = new Intent(ctx, MainActivity.class).putExtra("ir", activo ? "sonando" : "continuar")
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent piAbrir = PendingIntent.getActivity(ctx, activo ? 41 : 42, abrir, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.w_raiz, piAbrir);
        if (activo) {
            v.setOnClickPendingIntent(R.id.w_alt, accion(ctx, Reproductor.A_ALTERNAR, 43));
            v.setOnClickPendingIntent(R.id.w_sig, accion(ctx, Reproductor.A_SIG, 44));
            v.setOnClickPendingIntent(R.id.w_ant, accion(ctx, Reproductor.A_ANT, 45));
        } else {
            v.setOnClickPendingIntent(R.id.w_alt, piAbrir);
            v.setOnClickPendingIntent(R.id.w_sig, piAbrir);
            v.setOnClickPendingIntent(R.id.w_ant, piAbrir);
        }
        return v;
    }

    private static PendingIntent accion(Context ctx, String a, int req) {
        Intent i = new Intent(ctx, Reproductor.class).setAction(a);
        return PendingIntent.getForegroundService(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
