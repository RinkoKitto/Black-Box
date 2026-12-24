FROM python:3.12.16-slim-bookworm
WORKDIR /opt/safehouse_cloud
COPY safehouse_cloud /opt/safehouse_cloud/safehouse_cloud
COPY run.py /opt/safehouse_cloud/run.py
RUN python -B -c "import safehouse_cloud.server; print(safehouse_cloud.server.__file__)"
EXPOSE 18765
CMD ["python", "-u", "run.py"]
