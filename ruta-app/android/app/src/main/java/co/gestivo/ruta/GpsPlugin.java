package co.gestivo.ruta;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Lecturas del GPS de la tableta, una por segundo, sin wifi ni servicios de Google. */
@CapacitorPlugin(name = "Gps", permissions = @Permission(alias = "ubicacion", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }))
public class GpsPlugin extends Plugin {

    private LocationManager gps;

    // Los métodos vacíos son obligatorios antes de Android 11.
    private final LocationListener lecturas = new LocationListener() {
        @Override
        public void onLocationChanged(Location l) {
            JSObject o = new JSObject();
            o.put("lat", l.getLatitude());
            o.put("lon", l.getLongitude());
            o.put("precisionM", l.getAccuracy());
            o.put("horaGps", l.getTime());
            o.put("horaReloj", System.currentTimeMillis());
            o.put("velocidadMs", l.hasSpeed() ? (Object) l.getSpeed() : JSObject.NULL);
            o.put("rumbo", l.hasBearing() ? (Object) l.getBearing() : JSObject.NULL);
            notifyListeners("lectura", o);
        }

        @Override
        public void onProviderEnabled(String p) {}

        @Override
        public void onProviderDisabled(String p) {}

        @Override
        public void onStatusChanged(String p, int estado, Bundle extras) {}
    };

    private final GnssStatus.Callback satelites = new GnssStatus.Callback() {
        @Override
        public void onSatelliteStatusChanged(GnssStatus s) {
            int usados = 0;
            int conSenal = 0;
            float mejor = 0;
            for (int i = 0; i < s.getSatelliteCount(); i++) {
                if (s.usedInFix(i)) usados++;
                // Sin señal, el satélite solo está calculado: se sabe dónde debería estar.
                if (s.getCn0DbHz(i) > 0) conSenal++;
                mejor = Math.max(mejor, s.getCn0DbHz(i));
            }
            JSObject o = new JSObject();
            o.put("visibles", s.getSatelliteCount());
            o.put("usados", usados);
            o.put("conSenal", conSenal);
            o.put("mejorSenal", mejor);
            notifyListeners("satelites", o);
        }
    };

    @Override
    public void load() {
        gps = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
    }

    @PluginMethod
    public void iniciar(PluginCall call) {
        if (getPermissionState("ubicacion") == PermissionState.GRANTED) empezar(call);
        else requestPermissionForAlias("ubicacion", call, "alResponder");
    }

    @PermissionCallback
    private void alResponder(PluginCall call) {
        if (getPermissionState("ubicacion") == PermissionState.GRANTED) empezar(call);
        else call.reject("Falta permitir la ubicación precisa.");
    }

    @SuppressLint("MissingPermission")
    private void empezar(PluginCall call) {
        if (!gps.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            call.reject("La ubicación de la tableta está apagada.");
            return;
        }
        parar();
        gps.registerGnssStatusCallback(satelites, null);
        gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, lecturas, Looper.getMainLooper());
        call.resolve();
    }

    private void parar() {
        gps.removeUpdates(lecturas);
        gps.unregisterGnssStatusCallback(satelites);
    }

    @PluginMethod
    public void detener(PluginCall call) {
        parar();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        parar();
    }
}
