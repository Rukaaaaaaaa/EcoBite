@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\activate ( echo Chua co .venv. Chay setup.bat truoc. & pause & exit /b 1 )
call .venv\Scripts\activate
if exist models\ecobite-intent-v0\heads.pt ( set FLAGS= ) else ( echo [!] Khong thay models\ecobite-intent-v0 - chay che do keyword baseline. & set FLAGS=--no-model )
echo Mo http://127.0.0.1:8765 tren trinh duyet. Ctrl+C de tat.
python lab\backend\server.py %FLAGS%
pause
