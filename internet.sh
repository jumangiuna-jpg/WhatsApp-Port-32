#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
cd ~/WhatsApp-Port-32/puente || exit 1
printf "Clave (minimo 10 caracteres): "; stty -echo; read -r CLAVE; stty echo; echo
[ ${#CLAVE} -ge 10 ] || { echo "Clave muy corta"; exit 1; }
export CLAVE
pkill -f "node server.js"; pkill -f "127.0.0.1:3000"
cloudflared tunnel --url http://127.0.0.1:3000 >tunel.log 2>&1 &
trap 'pkill -f "127.0.0.1:3000"' EXIT
sleep 15
echo "DIRECCION PARA EL IPAD:"
grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' tunel.log | grep -v '//api\.' | head -1
node server.js | grep --line-buffered -v '^{'
