FROM python:3.12.16-slim-bookworm
WORKDIR /opt/blackbox
COPY blackbox /opt/blackbox/blackbox
COPY run.py /opt/blackbox/run.py
RUN python -B -c "from blackbox.server import Server; import blackbox.server; print(blackbox.server.__file__)"
EXPOSE 18764
CMD ["python", "-u", "run.py"]
