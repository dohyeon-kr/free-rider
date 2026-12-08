cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.36.0"
  sha256 arm:   "17192f387c668c2b839700a3829d00491182906104045c34e6c7bf9cce4ef9bb",
         intel: "07ccdf4b194d3b0f492000322ccc5395baca6ae91d5c5ad3aa7dcc2af80c3571"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
