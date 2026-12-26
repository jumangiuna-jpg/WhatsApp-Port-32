#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
cd ~/WhatsApp-Port-32/puente || exit 1
echo "Direcciones para el iPad:"
ifconfig 2>/dev/null | awk '/inet / && $2!="127.0.0.1"{print "http://"$2":3000"}'
node server.js | grep --line-buffered -v '^{'
