#!/data/data/com.termux/files/usr/bin/bash
termux-wake-lock
cd ~/WhatsApp-Port-32/puente || exit 1
rm -rf usuarios auth data.json media
W=https://throbbing-frog-6189.brenesomar2.workers.dev
pkill cloudflared; pkill -f multi.js; pkill -f server.js; sleep 2
APPKEY="$(cat ~/.wa_app)" node multi.js &
trap 'kill $(jobs -p) 2>/dev/null; pkill -f server.js; rm -rf usuarios' EXIT
cloudflared tunnel --protocol http2 --url http://127.0.0.1:3000 >tunel.log 2>&1 &
echo "Creando túnel..."
for i in $(seq 40); do
  U=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' tunel.log | grep -v '//api\.' | head -1)
  [ -n "$U" ] && break; sleep 2
done
[ -z "$U" ] && { echo "FALLO EL TUNEL:"; tail -n 6 tunel.log; exit 1; }
echo "Probando $U"; sleep 15
OK=
for i in $(seq 30); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' -m 8 "$U/")" = 200 ] && { OK=1; break; }; sleep 4
done
[ -z "$OK" ] && { echo "EL TUNEL NO RESPONDE:"; tail -n 6 tunel.log; }
echo "Worker: $(curl -s -X POST -H "x-token: $(cat ~/.wa_token)" --data "$U" $W)"
[ -n "$OK" ] && echo "TODO LISTO: abre la app"
wait
