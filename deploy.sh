#!/bin/bash
set -e

echo "=== Deploy do Ponto Eletrônico ==="

# Verifica se Docker está instalado
if ! command -v docker &> /dev/null; then
    echo "Erro: Docker não está instalado."
    exit 1
fi

# Variáveis
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
DOMAIN="${1:-ponto.seudominio.com.br}"

echo ""
echo "1. Subindo o container..."
cd "$APP_DIR"
docker compose up -d --build

echo ""
echo "2. Configurando nginx..."
NGINX_CONF="/etc/nginx/sites-available/ponto-eletronico"
NGINX_ENABLED="/etc/nginx/sites-enabled/ponto-eletronico"

# Copia e ajusta o domínio no nginx.conf
sudo cp "$APP_DIR/nginx.conf" "$NGINX_CONF"
sudo sed -i "s/ponto.seudominio.com.br/$DOMAIN/g" "$NGINX_CONF"

# Ativa o site
if [ ! -L "$NGINX_ENABLED" ]; then
    sudo ln -s "$NGINX_CONF" "$NGINX_ENABLED"
fi

# Testa e recarrega nginx
sudo nginx -t
sudo systemctl reload nginx

echo ""
echo "3. Configurando HTTPS com Certbot..."
if command -v certbot &> /dev/null; then
    sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect
    echo "   HTTPS configurado!"
else
    echo "   Certbot não encontrado. Instale com:"
    echo "   sudo apt install certbot python3-certbot-nginx"
    echo "   Depois rode: sudo certbot --nginx -d $DOMAIN"
fi

echo ""
echo "=== Deploy concluído! ==="
echo "Acesse: https://$DOMAIN"
echo "Login padrão: admin / 1234"
echo ""
echo "IMPORTANTE: Troque o PIN do admin após o primeiro acesso!"
