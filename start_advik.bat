@echo off
cd /d "%~dp0"
if "%ADVIK_LLM_URL%"=="" set ADVIK_LLM_URL=http://127.0.0.1:11434
if "%ADVIK_PORT%"=="" set ADVIK_PORT=8765
echo Starting Advik (LLM target: %ADVIK_LLM_URL%, Port: %ADVIK_PORT%)
python server\advik_server.py --port %ADVIK_PORT% --llm-url %ADVIK_LLM_URL% %*
pause
