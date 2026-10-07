@echo off
REM Tao moi truong ao (.venv) va cai thu vien. Chay 1 lan sau khi clone.
cd /d "%~dp0"
if not exist .venv ( python -m venv .venv || goto :err )
call .venv\Scripts\activate
python -m pip install --upgrade pip
pip install torch --index-url https://download.pytorch.org/whl/cpu || goto :err
pip install -r requirements.txt || goto :err
echo.
echo XONG. Tiep theo: chay run_lab.bat
pause
exit /b 0
:err
echo LOI: cai dat that bai. Kiem tra Python 3.10+ da cai va co trong PATH.
pause
exit /b 1
