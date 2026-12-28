#!/data/data/com.termux/files/usr/bin/bash
cd "$(dirname "$0")" || exit 1
GIST=iOS/WhatsAppPort32/Resources/gist.txt
termux-wake-lock
pkill -f 'cloudflared tunnel'
nohup cloudflared tunnel --protocol http2 --url http://127.0.0.1:${1:-3000} > tunel.log 2>&1 &

for i in $(seq 30); do
  U=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' tunel.log | grep -v '//api\.' | tail -n 1)
  [ -n "$U" ] && break; sleep 1
done
[ -z "$U" ] && { echo "No salio la URL, revisa tunel.log"; exit 1; }

echo "Esperando a que $U responda desde afuera..."
for i in $(seq 60); do
  C=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$U/")
  [ "$C" != "000" ] && [ "$C" != "530" ] && break
  sleep 2
done
[ "$C" = "000" ] || [ "$C" = "530" ] && { echo "El túnel no respondió a tiempo (código $C). Prueba de nuevo."; exit 1; }

echo "$U" > url.txt
if [ -s "$GIST" ]; then
  ID=$(cut -d/ -f5 "$GIST")
  gh api -X PATCH "gists/$ID" -f "files[url.txt][content]=$U" > /dev/null && echo "Publicada: $U"
else
  G=$(gh gist create url.txt) || exit 1
  echo "https://gist.githubusercontent.com/$(gh api user -q .login)/${G##*/}/raw/url.txt" > "$GIST"
  echo "Gist creado. Ahora: git add $GIST && git commit -m gist && git push"
fi
