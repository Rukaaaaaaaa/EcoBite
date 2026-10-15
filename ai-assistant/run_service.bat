@echo off
rem EcoBite AI service (the one the NestJS backend calls). Local development launcher: it only sets the SAFE DEFAULTS below, then
rem runs service\server.py, which validates everything and refuses to start when something is wrong.
rem   run_service.bat            start (loopback, port 8770)
rem   run_service.bat --check    validate the configuration only; starts nothing
rem Set AI_SERVICE_KEY yourself (same value as the backend's AI_SERVICE_KEY). Never write it in this file.
cd /d "%~dp0"
if not exist .venv\Scripts\activate ( echo Chua co .venv. Chay setup.bat truoc. & exit /b 1 )
call .venv\Scripts\activate
if not defined ECOBITE_MODEL_DIR set ECOBITE_MODEL_DIR=models\ecobite-intent-v0.4
if not defined ECOBITE_EXPECTED_MODEL_VERSION set ECOBITE_EXPECTED_MODEL_VERSION=v0.4
python service\server.py %*
