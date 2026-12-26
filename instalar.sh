pkg install -y nodejs-lts ffmpeg cloudflared
cd ~/WhatsApp-Port-32/puente && npm install
cp ../internet.sh $PREFIX/bin/wanet
chmod +x $PREFIX/bin/wanet
echo "Listo. Arranca con: NUMERO=tunumero wanet"
